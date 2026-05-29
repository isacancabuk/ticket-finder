import fs from "fs";

async function main() {
  const html = fs.readFileSync("scratch/strokes.html", "utf8");
  
  // Find Next.js data
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (nextDataMatch) {
    console.log("Found __NEXT_DATA__!");
    const nextData = JSON.parse(nextDataMatch[1]);
    console.log("Keys in nextData:", Object.keys(nextData));
    if (nextData.props) {
      console.log("Keys in props:", Object.keys(nextData.props));
      if (nextData.props.pageProps) {
        console.log("Keys in pageProps:", Object.keys(nextData.props.pageProps));
        console.log("Event status/state:", JSON.stringify(nextData.props.pageProps.eventDetails || nextData.props.pageProps.event || {}).slice(0, 1000));
        console.log("Event ID in pageProps:", nextData.props.pageProps.eventId || nextData.props.pageProps.event?.eventId);
        console.log("Full pageProps object keys & details:");
        console.log(JSON.stringify(nextData.props.pageProps, null, 2).slice(0, 2000));
      }
    }
  } else {
    console.log("__NEXT_DATA__ script NOT found!");
  }
}

main().catch(console.error);
