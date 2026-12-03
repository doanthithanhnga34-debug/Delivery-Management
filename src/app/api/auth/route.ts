
async function GET(request: Request) {
  const url = new URL(request.url);
  const shipperName = url.searchParams.get("shipperName")?.trim().toUpperCase();

}