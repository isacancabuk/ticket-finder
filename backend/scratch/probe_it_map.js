import axios from "axios";

async function probe() {
  const configId = "235802";
  
  // Try mapping vectors
  const urls = [
    `https://mapsapi.tmol.io/isc/geoJSON/geometry/config/${configId}/vector/seat/s_45`,
    `https://mapsapi.tmol.io/isc/geoJSON/geometry/config/${configId}/vector/seat/45`,
    `https://mapsapi.tmol.io/isc/geoJSON/geometry/config/${configId}/vector/seat/s_45.json`,
    `https://maps.tmol.io/maps/geoJSON/media/config/${configId}/vector/seat/s_45`,
    `https://maps.tmol.io/maps/geoJSON/media/config/${configId}/vector/seat/s_45.json`,
    `https://maps.tmol.io/maps/geoJSON/media/config/${configId}/vector/seat/45.json`
  ];

  const headers = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Referer": "https://www.ticketmaster.it/",
    "Origin": "https://www.ticketmaster.it",
  };

  for (const url of urls) {
    try {
      console.log(`Probing: ${url}`);
      const res = await axios.get(url, { headers, timeout: 5000 });
      console.log(`SUCCESS! Status: ${res.status}`);
      console.log(JSON.stringify(res.data).slice(0, 1000));
      return; // Stop if we find a working one
    } catch (err) {
      console.log(`Failed: ${err.message} (status: ${err.response?.status})`);
    }
  }
}

probe();
