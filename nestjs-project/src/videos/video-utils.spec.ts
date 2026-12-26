import { generatePublicId } from './public-id.util';
import { resolveTitle } from './video-title.util';

describe('generatePublicId', () => {
  it('should return 11 URL-safe characters, different on each call', () => {
    const ids = Array.from({ length: 100 }, generatePublicId);

    expect(ids.every((id) => /^[\w-]{11}$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(100);
  });
});

describe('resolveTitle', () => {
  it.each([
    ['Minha aula', 'aula.mp4', 'Minha aula'],
    [undefined, 'aula.mp4', 'aula'],
    [undefined, 'aula.final.mp4', 'aula.final'],
    [undefined, 'aula', 'aula'],
    [undefined, '.mp4', '.mp4'],
  ])('with title %p and file %p should be %p', (title, file, expected) => {
    expect(resolveTitle(title, file)).toBe(expected);
  });
});
