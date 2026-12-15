import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';

const MAX_HEADER_BYTES = 1024 * 1024;
const CRLF = Buffer.from('\r\n');
const HEADER_END = Buffer.from('\r\n\r\n');

export const extractMultipartBoundary = (contentType: string | undefined): string | null => {
  if (typeof contentType !== 'string' || !/^multipart\/form-data\s*;/i.test(contentType)) return null;
  const match = /;\s*boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = (match?.[1] ?? match?.[2] ?? '').trim();
  return /^[a-zA-Z0-9'()+_,.\/:=? -]{1,70}$/.test(boundary) ? boundary : null;
};

interface MultipartFilePart {
  readonly name: string;
  readonly filename: string | null;
  readonly content_type: string | null;
  readonly stream: Readable;
}

interface MultipartFormInput {
  readonly req: IncomingMessage;
  readonly boundary: string;
  readonly textFields: ReadonlySet<string>;
  readonly fileField: string;
  readonly maxTextBytes: number;
  readonly onTextField: (name: string, value: string) => void;
  readonly onFilePart: (part: MultipartFilePart) => Promise<void>;
}

const partHeaders = (raw: string): Omit<MultipartFilePart, 'stream'> => {
  const lines = raw.split('\r\n');
  const disposition = lines.find(line => /^content-disposition:/i.test(line));
  const mime = lines.find(line => /^content-type:/i.test(line));
  const name = disposition && /;\s*name="([^"]+)"/i.exec(disposition)?.[1];
  if (!name) throw new Error('malformed_part_header');
  return {
    name,
    filename: /;\s*filename="([^"]*)"/i.exec(disposition)?.[1] ?? null,
    content_type: mime?.slice('content-type:'.length).trim() ?? null,
  };
};

/** The caller supplies the closed field names and consumes the single file
 * stream. Reading each chunk on demand preserves backpressure through disk. */
export const parseMultipartForm = async (input: MultipartFormInput): Promise<void> => {
  const chunks = input.req.iterator({ destroyOnReturn: false });
  const boundary = Buffer.from(`--${input.boundary}`);
  const delimiter = Buffer.concat([CRLF, boundary]);
  let buffer: Buffer = Buffer.alloc(0);
  let textBytes = 0;
  let metadataBytes = 0;
  let fileSeen = false;

  const fill = async () => {
    const chunk = await chunks.next();
    if (chunk.done) throw new Error('truncated_multipart');
    buffer = Buffer.concat([buffer, chunk.value]);
  };
  const takeUntil = async (marker: Buffer, limit: number, overflow: string): Promise<Buffer> => {
    for (;;) {
      const index = buffer.indexOf(marker);
      if (index >= 0 && index <= limit) {
        const value = buffer.subarray(0, index);
        buffer = buffer.subarray(index + marker.length);
        return value;
      }
      if (index > limit || buffer.length > limit + marker.length) throw new Error(overflow);
      await fill();
    }
  };
  const fileBody = async function* (): AsyncGenerator<Buffer> {
    for (;;) {
      const index = buffer.indexOf(delimiter);
      if (index >= 0) {
        const value = buffer.subarray(0, index);
        buffer = buffer.subarray(index + delimiter.length);
        if (value.length) yield value;
        return;
      }
      const count = Math.max(0, buffer.length - delimiter.length + 1);
      if (count > 0) {
        const value = buffer.subarray(0, count);
        buffer = buffer.subarray(count);
        yield value;
      }
      await fill();
    }
  };

  try {
    const preamble = await takeUntil(boundary, MAX_HEADER_BYTES, 'prefile_buffer_overflow');
    metadataBytes += preamble.length;
    for (;;) {
      while (buffer.length < 2) await fill();
      if (buffer[0] === 45 && buffer[1] === 45) return;
      if (buffer[0] !== 13 || buffer[1] !== 10) throw new Error('malformed_part_header');
      buffer = buffer.subarray(2);
      const header = await takeUntil(HEADER_END, MAX_HEADER_BYTES - metadataBytes, 'prefile_buffer_overflow');
      metadataBytes += header.length + HEADER_END.length + delimiter.length;
      const part = partHeaders(header.toString('utf8'));
      if (part.name === input.fileField) {
        if (fileSeen) throw new Error('extra_file_part');
        fileSeen = true;
        const stream = Readable.from(fileBody(), { objectMode: false });
        try {
          await input.onFilePart({ ...part, stream });
          if (!stream.readableEnded) throw new Error('file_part_not_consumed');
        } finally {
          stream.destroy();
        }
      } else {
        if (part.filename !== null || !input.textFields.has(part.name)) throw new Error(`unknown_field:${part.name}`);
        const text = await takeUntil(delimiter, input.maxTextBytes - textBytes, 'text_fields_too_large');
        textBytes += text.length;
        input.onTextField(part.name, text.toString('utf8'));
      }
    }
  } finally {
    await chunks.return?.();
    input.req.resume();
  }
};
