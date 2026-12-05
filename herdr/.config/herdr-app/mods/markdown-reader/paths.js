/** @param {unknown} path @returns {path is string} */
export function isMarkdownPath(path) {
  return typeof path === "string" && /\.(md|markdown)$/i.test(path);
}

/** @param {unknown} path @returns {path is string} */
export function isReadablePath(path) {
  return typeof path === "string" && path.startsWith("/") && !/[\x00-\x1f\x7f]/.test(path) &&
    !path.split("/").some((part) => /^(\.env|\.ssh$|\.aws$)|credentials|secrets|token|\.(key|pem)$/i.test(part));
}
