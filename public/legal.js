// Fills in the contact email (set CONTACT_EMAIL in Cloudflare → Settings → Variables) on every legal page.
fetch('/api/config')
  .then((r) => r.json())
  .then((cfg) => {
    if (!cfg.contactEmail) return;
    document.querySelectorAll('.email').forEach((el) => {
      const a = document.createElement('a');
      a.href = 'mailto:' + cfg.contactEmail;
      a.textContent = cfg.contactEmail;
      el.replaceChildren(a);
    });
  })
  .catch(() => {});

// Language menu: open the same page in the chosen language. (Not an inline onchange="…": the
// Content-Security-Policy only runs scripts from files on this site.)
document.querySelectorAll('select[data-nav]').forEach((sel) => {
  sel.addEventListener('change', () => {
    if (sel.value.startsWith('/')) location.href = sel.value;
  });
});
