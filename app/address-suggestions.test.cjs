const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'home.js'),'utf8');
const website = source.slice(source.indexOf('function website('), source.indexOf("search.addEventListener('submit'"));
const matcher = source.slice(source.indexOf('function desktopAddressSuggestions('), source.indexOf("historyPanel.addEventListener('toggle', refreshHistory);"));
const entries = [
  {url:'https://github.com/nourarch-boop',label:'Nour GitHub',at:100},
  {url:'https://www.google.com/',label:'Google',at:300},
  {url:'https://github.com/nourarch-boop',label:'Older',at:10},
  {url:'https://gitlab.com/',label:'GitLab',at:200},
  {url:'https://example.com/',label:'Git tutorial',at:400}
];
const match = new Function('recentHistory',website + matcher + 'return desktopAddressSuggestions;')(() => entries);
assert.deepEqual(match('GIT').map(item => item.url),['https://gitlab.com/','https://github.com/nourarch-boop','https://example.com/']);
assert.equal(match('HTTPS://WWW.GOO').length,1);
assert.equal(match('noresults').length,0);
assert.equal(match('').length,0);
console.log('Address history suggestions passed.');
