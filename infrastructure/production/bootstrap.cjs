const { Database } = require('./apps/api/dist/database.js');
const { hashPassword } = require('./apps/api/dist/password.js');
const { readFileSync } = require('node:fs');

async function initialize() {
  const db = new Database();
  try {
    await db.$transaction(async (tx) => {
      const [state] = await tx.$queryRaw`SELECT initialized FROM "Installation" WHERE id = 1 FOR UPDATE`;
      if (state.initialized) return;
      const password = readFileSync('/run/first-password', 'utf8').trim();
      if (password.length < 20 || password.length > 128) throw Error('Invalid bootstrap password');
      await tx.user.create({
        data: { email: 'admin@fiiiiig.mooo.com', isAdmin: true, passwordHash: await hashPassword(password) },
      });
      await tx.installation.update({ where: { id: 1 }, data: { initialized: true, registrationOpen: false } });
    });
  } finally {
    await db.$disconnect();
  }
}

void initialize();
