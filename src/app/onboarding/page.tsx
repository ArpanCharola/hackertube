import { redirect } from "next/navigation";
import { Onboarding } from "@/components/Onboarding";
import { currentUser } from "@/lib/session.ts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up HackerTube" };

export default async function Page() {
  const user = await currentUser();
  if (user?.onboardedAt) redirect("/");
  return <Onboarding signedIn={!!user} />;
}
