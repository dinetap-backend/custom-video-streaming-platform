export async function transcodeVideo(inputPath: string): Promise<void> {
  throw new Error(`Video transcoding is not configured for input: ${inputPath}`);
}
