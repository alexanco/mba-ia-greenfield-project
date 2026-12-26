/* eslint-disable no-control-regex -- control characters are the target */
const UNSAFE_CHARACTERS = /[\u0000-\u001f\u007f-\u009f/\\]/g;

/**
 * `Content-Disposition` for a user-provided title: no line breaks or path
 * separators, an ASCII fallback, and the accents kept in `filename*` (RFC 6266).
 */
export function attachmentDisposition(
  title: string,
  extension: string,
): string {
  const baseName = title.replace(UNSAFE_CHARACTERS, ' ').trim() || 'video';
  const name = `${baseName}.${extension}`;
  const fallback = name.replace(/[^\x20-\x7e]|["%]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
