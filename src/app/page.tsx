import { redirect } from "next/navigation";
import { Feed } from "@/components/Feed";
import { currentUser } from "@/lib/session.ts";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await currentUser();
  if (!user) redirect("/onboarding");
  if (!user.onboardedAt) redirect("/onboarding");
  return <Feed email={user.email} />;
}
