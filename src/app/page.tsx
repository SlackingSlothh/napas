import { eq } from "drizzle-orm";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { getSession } from "@/lib/session";
import { ResetDemoButton } from "./reset-demo-button";

export default async function Home() {
  const session = await getSession();
  if (!session) throw new Error("Sesi demo tidak tersedia untuk halaman ini");

  const sessionProjects = await db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(eq(projects.sessionId, session.id))
    .orderBy(projects.createdAt);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-10 bg-zinc-50 px-6 py-12 text-zinc-900 sm:px-10">
      <header className="flex flex-col gap-6 border-b border-zinc-200 pb-8 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="mb-3 inline-flex rounded-full bg-emerald-100 px-3 py-1 text-sm font-semibold text-emerald-900">
            Mode Demo (Data Sintetis)
          </p>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Takar
          </h1>
          <p className="mt-2 max-w-xl text-zinc-600">
            Asisten komersial untuk freelancer developer solo.
          </p>
        </div>
        <ResetDemoButton />
      </header>

      <section aria-labelledby="projects-title">
        <h2 id="projects-title" className="text-xl font-semibold">
          Proyek demo Anda
        </h2>
        {sessionProjects.length > 0 ? (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {sessionProjects.map((project) => (
              <li
                className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm"
                key={project.id}
              >
                <h3 className="font-semibold leading-6">{project.name}</h3>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 rounded-xl border border-dashed border-zinc-300 p-5 text-zinc-600">
            Belum ada proyek pada sesi demo ini.
          </p>
        )}
      </section>
    </main>
  );
}
