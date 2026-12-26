/** D-417 slice 2 — one stored file as a recipe reads it before it acts on it
 *  (`core.storage.file.describe`): what it is and where it is kept, by its id alone, whether it was received,
 *  lies in a watched folder or comes from a connected file source. Its details, never its contents: a run's
 *  results are kept in the audit, so a file's text has no place among them. */
export interface StoredFileDescription {
  /** False when the server holds no file with that id now. Every other field is then empty. */
  readonly found: boolean;
  /** The file's own id. A message keeps a copy of each file sent with it under an id of its own; this is the id of
   *  the file the copy was made from, so a file named from a chat and the same file as it arrived are one. */
  readonly file_id: string;
  readonly filename: string;
  readonly mime_type: string | null;
  /** In bytes. Null when it is not known here (some files of a connected file source). */
  readonly size: number | null;
  /** The folder it lies in, said as `core.storage.file.save-to-folder` takes one (`documents/Receipts`). Null for a
   *  file in no folder of the owner's. */
  readonly folder: string | null;
  /** How it came: `mail_attachment`, `messenger_media`, `watched_folder`, … `unknown` when nothing says. */
  readonly origin: string;
  /** What a virus scan said (`clean`, `flagged`, `pending`), or `unscanned`. */
  readonly scan_status: string;
  /** Tells this file from another saved later in the same place under the same name, which has the same id: a
   *  received file's content, a folder's file's date and size. Null when nothing does. */
  readonly version: string | null;
}
