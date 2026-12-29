import { db } from "./index";
import { seedSession } from "./seed";

const DEV_SESSION_ID = "00000000-0000-4000-8000-000000000001";

async function main() {
  await seedSession(db, DEV_SESSION_ID);
  console.log("Seed selesai untuk sesi", DEV_SESSION_ID);
  await db.$client.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
