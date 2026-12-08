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
