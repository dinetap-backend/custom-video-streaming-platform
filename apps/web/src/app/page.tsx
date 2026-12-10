import VideoLibrary from "../components/video-player/video-library";

interface HomePageProps {
  searchParams: {
    q?: string | string[];
  };
}

export default function HomePage({ searchParams }: HomePageProps) {
  const value = Array.isArray(searchParams.q)
    ? searchParams.q[0]
    : searchParams.q;
  const initialSearch = value?.trim().slice(0, 200) ?? "";

  return <VideoLibrary key={initialSearch} initialSearch={initialSearch} />;
}
