import UserProfilePage from "../../../components/users/user-profile-page";

export default function UserProfileRoute({
  params
}: {
  params: { id: string };
}) {
  return <UserProfilePage key={params.id} userId={params.id} />;
}
