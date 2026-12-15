import {
  createSharedFileStore,
  SHARED_FILE_HASH_PREFIX,
  SHARED_FILE_MAX_BYTES,
} from '../files/shared-file-draft.js';
import { createSharedNoteStore, readSharedNoteForm, sharedNoteHash } from '../data/shared-note-draft.js';

const handoff = ({ id, occupied }: { id: string; occupied: boolean }): string => id + (occupied ? '/occupied' : '');

/** Handle the OS share as a local draft, including when Recued is offline. */
export const receive = async (request: Request, scope: string): Promise<Response> => {
  const app = new URL('./', scope);
  const redirect = (hash: string): Response => {
    app.hash = hash;
    return Response.redirect(app.href, 303);
  };
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return redirect(SHARED_FILE_HASH_PREFIX + 'invalid');
  }

  // A supplied attachment keeps the existing Files flow, even when the
  // sending app also supplied a title or caption.
  const files = form.getAll('file').filter(file => !(file instanceof File && file.name === '' && file.size === 0));
  if (files.length > 0) {
    const file = files[0];
    if (files.length !== 1 || !(file instanceof File) || file.size === 0) return redirect(SHARED_FILE_HASH_PREFIX + 'invalid');
    if (file.size > SHARED_FILE_MAX_BYTES) return redirect(SHARED_FILE_HASH_PREFIX + 'too-large');
    try {
      return redirect(SHARED_FILE_HASH_PREFIX + handoff(await createSharedFileStore(app).stage(file)));
    } catch {
      return redirect(SHARED_FILE_HASH_PREFIX + 'storage');
    }
  }

  const note = readSharedNoteForm(form);
  if ('problem' in note) return redirect(sharedNoteHash(note));
  try {
    return redirect(sharedNoteHash(await createSharedNoteStore(app).stage(note.content)));
  } catch {
    return redirect(sharedNoteHash({ problem: 'storage' }));
  }
};
