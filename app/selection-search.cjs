const services = [
  ['google','Search Google','https://www.google.com/search','q'],
  ['youtube','Search YouTube','https://www.youtube.com/results','search_query'],
  ['images','Search Google Images','https://www.google.com/search','q',{tbm:'isch'}],
  ['maps','Search Google Maps','https://www.google.com/maps/search/','query',{api:'1'}],
  ['translate','Translate with Google','https://translate.google.com/','text',{sl:'auto',tl:'en',op:'translate'}],
  ['wiki','Search Wikipedia','https://en.wikipedia.org/w/index.php','search']
];
function selectionSearches(selection) {
  const query = Array.from(selection.trim()).slice(0,500).join('');
  if (!query) return [];
  return services.map(([id,label,base,parameter,options]) => {
    const url = new URL(base);
    url.search = new URLSearchParams({...options,[parameter]:query});
    return {id,label,address:url.href};
  });
}
module.exports = {selectionSearches};
