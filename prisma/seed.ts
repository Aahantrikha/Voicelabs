import { ensureBootstrapWorkspace } from "../src/lib/auth";
import { prisma } from "../src/lib/prisma";

async function main() {
  const { user, workspace } = await ensureBootstrapWorkspace();
  console.log(
    `Seeded user=${user.email} workspace=${workspace.name} (${workspace.residency})`,
  );
}

main()
  .catch((err) => {
    console.error("Seed error:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
