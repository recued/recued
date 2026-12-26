/** D-417 (F1) — what makes two files that arrived "the same kind": where each came, and the shape of its name.
 *
 *  The shape is the name lowercased, with every run of digits and every month's name (in full or short) written `#`,
 *  its extension kept: `Statement 2026-11.pdf` and `Statement 2026-12.pdf` are both `statement #-#.pdf`. It is exact,
 *  as D-348 §8.5 asks of a key (nothing is "like" another), and Recued works it out without a model. A name with no
 *  extension takes the file's type (`mime_type`) beside it; a file with no name, or with neither, has no key.
 *
 *  Slice 3 — a connected folder holds folders, so where a file of one came is the folder it is in, written as a name is
 *  (`bills/#`, and `''` at the connected folder's own top). Otherwise what an automation saves under `documents/Receipts`
 *  would be of the kind it starts on in `documents`: it would start it again, and count as one the owner left alone.
 *
 *  A trigger's filter compares exact values, so a file's event says both (`fileEventEmitter`, `arrivalFileShapesOf`).
 *  They are made from the file's name as the event is announced, never stored: they cannot differ from it. */

import type { CollectionEmitOptions, CollectionEventEmitter } from './collections/events.js';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december'] as const;
/** Longest first, so `september` is one month rather than `sep` and the rest. */
const MONTH_WORDS = [...new Set<string>([...MONTHS, ...MONTHS.map(month => month.slice(0, 3)), 'sept'])]
  .sort((a, b) => b.length - a.length);
/** A month's name as a word of its own, with no letter either side: `nov2026`, `11-nov` and `nov_2026` count, and
 *  `mayday` and `marketing` do not. */
const MONTH = new RegExp(`(?<!\\p{L})(?:${MONTH_WORDS.join('|')})(?!\\p{L})`, 'gu');
const DIGITS = /\p{Nd}+/gu;
/** An extension: after the name's last dot, one to eight letters or digits with a letter among them, and a name
 *  before it. `track.mp3` keeps `mp3`; `report.2026` and `.bashrc` have none. */
const EXTENSION = /^(.*[^.])\.((?=\p{N}*\p{L})[\p{L}\p{N}]{1,8})$/u;

/** A name as F1 compares it: composed (a Mac's folder spells an accent apart from its letter), trimmed, lowercased. */
const plainName = (filename: unknown): string =>
  (typeof filename === 'string' ? filename.normalize('NFC').trim().toLowerCase() : '');

export interface ArrivalFileName {
  /** `statement #-#.pdf` */
  readonly shape: string;
  /** Whether the name ends in an extension, which the shape keeps. */
  readonly extension: boolean;
}

const shapeOf = (plain: string): string => plain.replace(MONTH, '#').replace(DIGITS, '#');

/** The shape of a file's name (F1); `undefined` for a name that is not text, or is empty. */
export const arrivalFileNameOf = (filename: unknown): ArrivalFileName | undefined => {
  const name = plainName(filename);
  if (name === '') return undefined;
  const split = EXTENSION.exec(name);
  const shape = shapeOf(split?.[1] ?? name);
  return split ? { shape: `${shape}.${split[2]!}`, extension: true } : { shape, extension: false };
};

/** The shape of the folder a file is in, inside its connected folder, from its path there: `Bills/2026/may.pdf` is in
 *  `bills/#`, and a file at the top in `''`. */
export const arrivalFolderShapeOf = (path: string): string => path.split('/').slice(0, -1).map(plainName).map(shapeOf).join('/');

/** What a file's event says of its kind beside its own fields: the shape of its name, `null` when it has none, and for
 *  a connected folder's file (one with a `path`) the shape of the folder it is in. */
export const arrivalFileShapesOf = (fields: Readonly<Record<string, unknown>>):
  { readonly name_shape: string | null; readonly folder_shape?: string } => ({
  name_shape: arrivalFileNameOf(fields.filename)?.shape ?? null,
  ...(typeof fields.path === 'string' ? { folder_shape: arrivalFolderShapeOf(fields.path) } : {}),
});

/** A file collection's emitter: every event of its that carries the file's fields carries their shapes too. */
export const fileEventEmitter = (emitter: CollectionEventEmitter): CollectionEventEmitter => {
  const shaped = (options: CollectionEmitOptions | undefined): CollectionEmitOptions | undefined =>
    (options?.record === undefined ? options : { ...options, record: { ...options.record, ...arrivalFileShapesOf(options.record) } });
  return {
    ...emitter,
    created: (record_id, options) => emitter.created(record_id, shaped(options)),
    updated: (record_id, prev, changed_fields, options) => emitter.updated(record_id, prev, changed_fields, shaped(options)),
  };
};

/** A type without its parameters (`text/plain; charset=utf-8` is `text/plain`); `undefined` for anything else. */
const typeOf = (mime_type: unknown): string | undefined => {
  if (typeof mime_type !== 'string') return undefined;
  const essence = mime_type.split(';')[0]!.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/u.test(essence) ? essence : undefined;
};

/** Where a file came (F1): a connected folder, by its name, and the folder inside it (`arrivalFolderShapeOf`); a
 *  received file, by how it came. */
export type ArrivalFileWhere = { readonly folder: string; readonly inside: string } | { readonly origin: string };

/** A file's key (F1): where it came and the shape of its name, with its type when its name has no extension.
 *  `undefined` when it has no name, or neither an extension nor a type. */
export const arrivalFileKeyOf = (where: ArrivalFileWhere, filename: unknown, mime_type: unknown): string | undefined => {
  const name = arrivalFileNameOf(filename);
  if (name === undefined) return undefined;
  const type = name.extension ? null : typeOf(mime_type);
  if (type === undefined) return undefined;
  const place = 'folder' in where ? ['folder', where.folder, where.inside] : ['origin', where.origin];
  return JSON.stringify(['file', ...place, name.shape, type]);
};

/** F5 — programs and scripts, by their extension, and office files that carry macros. */
const PROGRAM_EXTENSIONS: ReadonlySet<string> = new Set([
  // Windows
  'exe', 'msi', 'msp', 'msix', 'appx', 'bat', 'cmd', 'com', 'scr', 'pif', 'cpl', 'dll', 'sys', 'ocx', 'ps1', 'psm1',
  'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta', 'lnk', 'reg', 'inf', 'url',
  // macOS, Linux, phones, and the languages a script is written in
  'app', 'command', 'tool', 'pkg', 'mpkg', 'dmg', 'scpt', 'applescript', 'workflow', 'sh', 'bash', 'zsh', 'csh', 'ksh',
  'fish', 'run', 'bin', 'elf', 'appimage', 'deb', 'rpm', 'apk', 'xapk', 'ipa', 'jar', 'class', 'mjs', 'cjs', 'py',
  'pyw', 'pyc', 'pl', 'rb', 'php', 'lua',
  // Office files with macros
  'docm', 'dotm', 'xlsm', 'xltm', 'xlam', 'pptm', 'potm', 'ppam',
]);

/** F5 — the same, by the type a sender or a folder gave it. */
const PROGRAM_TYPES: ReadonlySet<string> = new Set([
  'application/x-msdownload', 'application/x-ms-installer', 'application/x-msi', 'application/x-msdos-program',
  'application/vnd.microsoft.portable-executable', 'application/x-executable', 'application/x-elf',
  'application/x-mach-binary', 'application/x-sharedlib', 'application/x-sh', 'application/x-shellscript',
  'text/x-shellscript', 'application/x-csh', 'application/javascript', 'text/javascript', 'application/ecmascript',
  'text/ecmascript', 'application/x-python-code', 'text/x-python', 'text/x-script.python', 'application/x-perl',
  'text/x-perl', 'application/x-ruby', 'text/x-ruby', 'application/x-php', 'text/x-php', 'application/x-bat',
  'application/java-archive', 'application/x-java-archive', 'application/vnd.android.package-archive',
  'application/x-apple-diskimage', 'application/x-newton-compatible-pkg', 'application/hta',
  'application/vnd.ms-word.document.macroenabled.12', 'application/vnd.ms-excel.sheet.macroenabled.12',
  'application/vnd.ms-powerpoint.presentation.macroenabled.12',
]);

/** F5 — a program or a script, by its name's extension or its type: never offered or suggested. */
export const arrivalFileIsProgram = (filename: unknown, mime_type: unknown): boolean => {
  const extension = EXTENSION.exec(plainName(filename))?.[2];
  return (extension !== undefined && PROGRAM_EXTENSIONS.has(extension)) || PROGRAM_TYPES.has(typeOf(mime_type) ?? '');
};
