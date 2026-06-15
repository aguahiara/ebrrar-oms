import { notFound } from "next/navigation";
import { requirePermission, adminGetUserProfileWithRoles } from "@/lib/auth";
import UserDetailClient from "./user-detail-client";

interface Props {
  params: Promise<{ id: string }>;
}

export const dynamic = "force-dynamic";

export default async function SuperAdminUserDetailPage({ params }: Props) {
  const session = await requirePermission("manage_users");
  const { id } = await params;
  const user = await adminGetUserProfileWithRoles(id);
  if (!user) notFound();

  return (
    <UserDetailClient
      user={user}
      actorAuthUserId={session.user.id}
    />
  );
}
