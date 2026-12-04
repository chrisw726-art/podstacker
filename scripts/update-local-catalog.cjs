/* Refresh the permitted, bundled US discovery snapshot. No account or API secret required.
 * Run deliberately during maintenance, never on a phone or on every search.
 * Sources: Census Gazetteer (public data) and Podcast Index public exports (expressly mirrorable).
 * This is publisher-reported location data, not independent verification of production origin.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const SOURCES = {
  places: 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2026_Gazetteer/2026_Gaz_place_national.zip',
  states: 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2026_Gazetteer/2026_Gaz_state_national.zip',
  locations: 'https://public.podcastindex.org/locations.json',
};
const USER_AGENT = 'PodStacker/1.0 (local podcast catalog maintenance; https://bywojo.com)';
function normalize(value) {return String(value).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
function cleanCity(value) {return String(value).replace(/\s+(?:city and borough|municipality|city|town|village|borough|CDP|zona urbana|comunidad)$/i,'').trim();}
function extractText(zip) {
  let end=-1;
  for(let i=zip.length-22;i>=Math.max(0,zip.length-65557);i--)if(zip.readUInt32LE(i)===0x06054b50){end=i;break;}
  if(end<0)throw Error('Invalid Gazetteer ZIP');
  const entries=zip.readUInt16LE(end+10);let cursor=zip.readUInt32LE(end+16);
  for(let i=0;i<entries;i++) {
    if(zip.readUInt32LE(cursor)!==0x02014b50)throw Error('Invalid ZIP directory');
    const method=zip.readUInt16LE(cursor+10),compressed=zip.readUInt32LE(cursor+20),size=zip.readUInt32LE(cursor+24);
    const nameLength=zip.readUInt16LE(cursor+28),extra=zip.readUInt16LE(cursor+30),comment=zip.readUInt16LE(cursor+32),offset=zip.readUInt32LE(cursor+42);
    const name=zip.toString('utf8',cursor+46,cursor+46+nameLength);
    cursor+=46+nameLength+extra+comment;
    if(!/\.txt$/i.test(name))continue;
    if(size>20_000_000||compressed>10_000_000)throw Error('Gazetteer text exceeds expected size');
    if(zip.readUInt32LE(offset)!==0x04034b50)throw Error('Invalid ZIP entry');
    const start=offset+30+zip.readUInt16LE(offset+26)+zip.readUInt16LE(offset+28);
    const body=zip.subarray(start,start+compressed);
    const data=method===8?zlib.inflateRawSync(body,{maxOutputLength:20_000_000}):method===0?body:null;
    if(!data||data.length!==size)throw Error('Unsupported/truncated Gazetteer text');
    return data.toString('utf8');
  }
  throw Error('No Gazetteer text');
}
function table(text) {
  const lines=text.trim().split(/\r?\n/),fields=lines.shift().split('|').map(x=>x.trim());
  return lines.map(line=>{const values=line.split('|');return Object.fromEntries(fields.map((field,i)=>[field,(values[i]||'').trim()]));});
}
async function download(url) {
  const response=await fetch(url,{headers:{'User-Agent':USER_AGENT},signal:AbortSignal.timeout(60000)});
  if(!response.ok)throw Error('Source failed '+response.status+' '+url);
  const bytes=Buffer.from(await response.arrayBuffer());
  if(bytes.length>20_000_000)throw Error('Source exceeds expected size');
  return bytes;
}
async function generate() {
  const stateRows=table(extractText(await download(SOURCES.states)));
  const states=stateRows.filter(row=>row.USPS!=='PR').map(row=>({code:row.USPS,name:row.NAME})).sort((a,b)=>a.name.localeCompare(b.name));
  if(states.length!==51||!states.some(x=>x.code==='WY'&&x.name==='Wyoming'))throw Error('Unexpected US state source');
  const stateMap=new Map(states.map(x=>[x.code,x]));
  const cities=Object.fromEntries(states.map(x=>[x.code,[]]));
  for(const row of table(extractText(await download(SOURCES.places))))if(stateMap.has(row.USPS))cities[row.USPS].push(cleanCity(row.NAME));
  const cityLookup=new Map();
  for(const state of states) {
    cities[state.code]=[...new Set(cities[state.code])].sort((a,b)=>a.localeCompare(b));
    cityLookup.set(state.code,new Map(cities[state.code].map(city=>[normalize(city),city])));
  }
  const rows=JSON.parse((await download(SOURCES.locations)).toString('utf8'));
  if(!Array.isArray(rows))throw Error('Unexpected locations source');
  const records=[],seen=new Set();
  for(const row of rows) {
    if(row.rel!=='creator'||!row.feedId||!row.title||!row.url||seen.has(String(row.feedId)))continue;
    if(row.medium&&row.medium!=='podcast')continue;
    if(row.country&&String(row.country).toUpperCase()!=='US')continue;
    let feed;try{feed=new URL(row.url);if(!['http:','https:'].includes(feed.protocol)||feed.username||feed.password)continue;}catch{continue;}
    const parts=String(row.locale||'').split(',').map(x=>x.trim()).filter(Boolean);
    if(/^(?:USA|US|United States(?: of America)?)$/i.test(parts.at(-1)||''))parts.pop();
    if(/^\d{5}(?:-\d{4})?$/.test(parts.at(-1)||''))parts.pop();
    const statePart=(parts.at(-1)||'').replace(/\s+\d{5}(?:-\d{4})?$/,'');
    const state=states.find(x=>normalize(statePart)===normalize(x.name)||statePart.toUpperCase()===x.code);
    if(!state)continue;
    parts.pop();
    let city;
    for(let i=parts.length-1;i>=0;i--) {
      const candidate=cityLookup.get(state.code).get(normalize(parts[i]));
      if(candidate){city=candidate;break;}
    }
    // A location tag is a publisher assertion. Placeholder/test-like listings are excluded from this seed.
    if(/^(?:test(?: podcast)?|testing|yyy|untitled|asdf|podcast title)$/i.test(String(row.title).trim()))continue;
    records.push({id:String(row.feedId),title:String(row.title),feedUrl:String(row.url),...(row.image?{artworkUrl:String(row.image)}:{}),stateCode:state.code,...(city?{city}:{}),locationName:String(row.locale)});
    seen.add(String(row.feedId));
  }
  records.sort((a,b)=>a.stateCode.localeCompare(b.stateCode)||String(a.city||'').localeCompare(b.city||'')||a.title.localeCompare(b.title));
  if(records.length<100)throw Error('Unexpectedly small US creator snapshot');
  const updatedAt=new Date().toISOString();
  return {
    'src/data/usPlaces.json':JSON.stringify({updatedAt,sourceUrls:[SOURCES.states,SOURCES.places],attribution:'US Census Bureau, 2026 Gazetteer Files',states,cities})+'\n',
    'src/data/localPodcastIndex.json':JSON.stringify({updatedAt,sourceUrl:SOURCES.locations,attribution:'Podcast Index public location export; publisher-reported creator locations',records})+'\n',
  };
}
async function main() {
  const files=await generate();
  if(process.argv[2]==='--stage'&&process.argv[3]) {
    fs.writeFileSync(path.resolve(process.argv[3]),JSON.stringify(files));
  }else if(process.argv[2]==='--write') {
    const root=path.resolve(__dirname,'..');
    if(!fs.existsSync(path.join(root,'package.json'))||!fs.existsSync(path.join(root,'src')))throw Error('Run from PodStacker scripts directory');
    for(const [file,content] of Object.entries(files)){fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});fs.writeFileSync(path.join(root,file),content);}
  }else throw Error('Use --stage <payload.json> or --write (updates bundled source assets only)');
  const places=JSON.parse(files['src/data/usPlaces.json']),catalog=JSON.parse(files['src/data/localPodcastIndex.json']);
  console.log(JSON.stringify({states:places.states.length,cities:Object.values(places.cities).reduce((n,list)=>n+list.length,0),creatorFeeds:catalog.records.length,wyoming:catalog.records.filter(x=>x.stateCode==='WY').map(x=>({title:x.title,city:x.city})),bytes:Object.fromEntries(Object.entries(files).map(([k,v])=>[k,Buffer.byteLength(v)]))}));
}
module.exports={generate,extractText,table,cleanCity,normalize};
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
