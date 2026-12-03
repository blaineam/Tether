// Shared lobby "rename" control. mountRename(anchor, apply, current) inserts a
// small row above `anchor`; apply(newName) does the page-specific work.
// Idempotent: mounting twice reuses the existing row.
export function mountRename(anchor, apply, current) {
  let row = document.getElementById("rename-row");
  if (!row) {
    row = document.createElement("form");
    row.id = "rename-row";
    row.style.cssText = "display:flex;gap:8px;margin:0 0 12px";
    row.innerHTML = '<input id="rename-input" maxlength="16" autocomplete="off" aria-label="Your name" placeholder="Your name" style="flex:1;min-width:0;text-transform:none;letter-spacing:0;text-align:left;font:inherit;padding:10px 12px;border-radius:12px;border:1px solid var(--line,#444);background:var(--card,transparent);color:inherit">' +
      '<button type="submit" style="font:inherit;padding:10px 14px;border-radius:12px;border:1px solid var(--line,#444);background:var(--card,transparent);color:inherit;cursor:pointer">Rename</button>';
    row.onsubmit = (e) => {
      e.preventDefault();
      const n = row.querySelector("input").value.trim().slice(0, 16);
      if (n) apply(n);
    };
    anchor.parentNode.insertBefore(row, anchor);
  }
  const inp = row.querySelector("input");
  if (document.activeElement !== inp) inp.value = current || "";
}
