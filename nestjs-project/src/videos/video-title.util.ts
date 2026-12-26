/** The given title or, without one, the file name without its extension. */
export function resolveTitle(
  title: string | undefined,
  fileName: string,
): string {
  if (title) return title;
  return fileName.replace(/\.[^.]*$/, '') || fileName;
}
