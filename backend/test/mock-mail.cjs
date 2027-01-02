// Replaces real email during tests: the last message is kept in a file
global.fetch = async (url, options) => {
  require('fs').writeFileSync(process.env.MAIL_FILE, options.body);
  return { ok: true };
};
