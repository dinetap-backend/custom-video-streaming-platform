import WatchPage from "../../../components/watch/watch-page";

export default function VideoWatchRoute({
  params
}: {
  params: { id: string };
}) {
  return <WatchPage videoId={params.id} />;
}
