/** Scrolls to and focuses the first element (by id) that exists, marks it invalid. Returns whether one was found. */
export function scrollToFirstError(ids: string[]): boolean {
  for (const id of ids) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
    el.setAttribute("aria-invalid", "true");
    return true;
  }
  return false;
}
