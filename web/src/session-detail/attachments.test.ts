import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_BYTES, readAttachment, splitDataUrl, vetFiles } from './attachments';

const f = (name: string, type: string, size = 10) => ({ name, type, size });

describe('vetFiles', () => {
  it('accepts supported images and explains each refusal', () => {
    const { accepted, problems } = vetFiles(0, [f('a.png', 'image/png'), f('b.svg', 'image/svg+xml'), f('c.jpg', 'image/jpeg', MAX_IMAGE_BYTES + 1), f('d.webp', 'image/webp')]);
    expect(accepted.map((x) => x.name)).toEqual(['a.png', 'd.webp']);
    expect(problems).toEqual(['b.svg: only PNG, JPEG, GIF and WebP images can be attached', 'c.jpg: larger than 5 MB']);
  });

  it('stops at four images in total', () => {
    const { accepted, problems } = vetFiles(3, [f('a.png', 'image/png'), f('b.png', 'image/png')]);
    expect(accepted).toHaveLength(1);
    expect(problems).toEqual(['b.png: at most 4 images per prompt']);
  });
});

describe('splitDataUrl', () => {
  it('splits base64 data URLs only', () => {
    expect(splitDataUrl('data:image/png;base64,QUJD')).toEqual({ media_type: 'image/png', data: 'QUJD' });
    expect(splitDataUrl('data:text/plain,hello')).toBeNull();
    expect(splitDataUrl('https://example.com/a.png')).toBeNull();
  });
});

describe('readAttachment', () => {
  it('reads a file into base64 with a preview', async () => {
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'shot.png', { type: 'image/png' });
    const a = await readAttachment(file);
    expect(a).toMatchObject({ name: 'shot.png', media_type: 'image/png', data: 'iVBORw==', bytes: 4 });
    expect(a.preview.startsWith('data:image/png;base64,')).toBe(true);
  });
});
