import type { Metadata } from "next";

import { requireUser } from "@/server/current-user";

import { ApplicationForm } from "../application-form";

export const metadata: Metadata = { title: "Add application · RoleRadar" };

export default async function NewApplicationPage() {
  await requireUser();

  return (
    <main className="mx-auto max-w-2xl px-6 py-10">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight text-neutral-900">
        Add application
      </h1>
      <ApplicationForm />
    </main>
  );
}
