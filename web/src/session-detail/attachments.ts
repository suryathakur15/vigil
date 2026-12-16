import type { PromptImage } from '../lib/types';

/** Mirrors the daemon's limits, so a bad file is refused before it is uploaded. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export type Attachment = PromptImage & {
  id: string;
  name: string;
  bytes: number;
  /** data: URL for the thumbnail; never leaves the page except as `data`. */
  preview: string;
};

type FileLike = { name: string; type: string; size: number };

/** Splits files into the ones that can be attached and a message for each that cannot. */
export function vetFiles<F extends FileLike>(already: number, files: readonly F[]): { accepted: F[]; problems: string[] } {
  const accepted: F[] = [];
  const problems: string[] = [];
  for (const f of files) {
    const name = f.name || 'pasted image';
    if (!IMAGE_TYPES.some((t) => t === f.type)) problems.push(`${name}: only PNG, JPEG, GIF and WebP images can be attached`);
    else if (f.size > MAX_IMAGE_BYTES) problems.push(`${name}: larger than 5 MB`);
    else if (already + accepted.length >= MAX_IMAGES) problems.push(`${name}: at most ${MAX_IMAGES} images per prompt`);
    else accepted.push(f);
  }
  return { accepted, problems };
}

/** "data:image/png;base64,AAAA" -> its parts, or null when it is not a base64 data URL. */
export function splitDataUrl(url: string): { media_type: string; data: string } | null {
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,(.+)$/i.exec(url);
  const [, type, data] = m ?? [];
  return type && data ? { media_type: type.toLowerCase(), data } : null;
}

let counter = 0;

export function readAttachment(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error(`could not read ${file.name}`));
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      const parts = splitDataUrl(url);
      if (!parts) {
        reject(new Error(`could not read ${file.name || 'the image'}`));
        return;
      }
      counter += 1;
      resolve({ ...parts, media_type: file.type, id: `att-${counter}`, name: file.name || 'pasted image', bytes: file.size, preview: url });
    };
    reader.readAsDataURL(file);
  });
}

/** Image files from a paste or drop; other kinds of content are left alone. */
export function imageFiles(list: DataTransfer | null): File[] {
  if (!list) return [];
  return Array.from(list.files).filter((f) => f.type.startsWith('image/'));
}
