const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load-typescript.cjs');

const states = [
  { code: 'WY', name: 'Wyoming' }, { code: 'CA', name: 'California' },
  { code: 'NY', name: 'New York' }, { code: 'GA', name: 'Georgia' }, { code: 'IN', name: 'Indiana' },
];
const stateApi = { getUSState: code => states.find(state => state.code === code) };
function record(id, title, feed = 'https://feeds.example/' + id) {
  return { collectionId: id, collectionName: title, artistName: 'Test publisher', feedUrl: feed, artworkUrl600: 'https://art.example/' + id + '.jpg' };
}
function rss(description, extra = '', title = 'Gillette community show') {
  return '<rss xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>' + title + '</title><itunes:author>Local publisher</itunes:author><description>' + description + '</description>' + extra + '<item><description>Episode about Gillette, Wyoming</description></item></channel></rss>';
}
function fixture(t, { directory, feed, records = [], saved } = {}) {
  const previous = global.fetch;
  const urls = [], feeds = [], writes = [];
  global.fetch = async (url, options) => {
    const parsed = new URL(url); urls.push({ url: parsed, options });
    const data = directory ? await directory(parsed, options) : { results: [] };
    return data instanceof Response ? data : Response.json(data);
  };
  t.after(() => { global.fetch = previous; });
  const apple = load('src/lib/directories/apple.ts');
  const api = load('src/lib/directories/localDiscovery.ts', {
    './apple': apple,
    '../usPlaces': stateApi,
    '../storage': {
      readJson: async (_key, fallback) => saved ?? fallback,
      writeJson: async (key, value) => { writes.push({ key, value: JSON.parse(JSON.stringify(value)) }); },
    },
    '../../data/localPodcastIndex.json': { updatedAt: new Date().toISOString(), sourceUrl: 'https://public.podcastindex.org/locations.json', records },
    'expo/fetch': { fetch: async (url, options) => {
      feeds.push({ url, options });
      const body = feed ? await feed(url, options) : rss('Our podcast is based in Gillette, Wyoming.');
      return body instanceof Response ? body : new Response(body);
    } },
  });
  return { api, urls, feeds, writes };
}
function podcast(title = 'A show', feedUrl = 'https://feeds.example/a') { return { id: 'apple:1', title, feedUrl, source: 'apple', addedAt: 1 }; }
function scope(api, city = 'Gillette', stateCode = 'WY') { return api.getLocalDiscoveryScope({ stateCode, city }); }

test('local scope requires a state and partitions state, city, and native text topic', async t => {
  const { api } = fixture(t);
  const first = api.getLocalDiscoveryScope({ stateCode: ' wy ', city: '  Gillette ', query: '  café   news  ' });
  assert.equal(first.stateCode, 'WY'); assert.equal(first.city, 'Gillette'); assert.equal(first.query, 'café news');
  assert.equal(first.key, api.getLocalDiscoveryScope({ stateCode: 'WY', city: 'GILLETTE', query: 'cafe news' }).key);
  assert.notEqual(first.key, api.getLocalDiscoveryScope({ stateCode: 'CA', city: 'Gillette', query: 'café news' }).key);
  assert.notEqual(first.key, api.getLocalDiscoveryScope({ stateCode: 'WY', query: 'café news' }).key);
  assert.throws(() => api.getLocalDiscoveryScope({ stateCode: 'ZZ' }), /state/);
  assert.throws(() => api.getLocalDiscoveryScope({ stateCode: 'WY', city: 'x'.repeat(101) }), /shorten/);
});

test('local candidate normalization rejects private addresses and deduplicates feed identity across providers', t => {
  const { api } = fixture(t);
  for (const url of ['file:///phone/data', 'http://localhost/rss', 'http://127.0.0.1/rss', 'http://2130706433/rss', 'http://10.0.0.1/rss', 'http://172.20.0.1/rss', 'http://192.168.4.2/rss', 'http://[::1]/rss', 'https://name:secret@feed.example/rss', 'https://printer.local/rss']) {
    assert.equal(api.publicLocalUrl(url), undefined, url);
  }
  assert.equal(api.publicLocalUrl('https://fcpodcast.example/rss'), 'https://fcpodcast.example/rss');
  const one = podcast('One');
  assert.deepEqual(api.distinctLocalPodcasts([one, { ...one, id: 'podcastindex:2', feedUrl: 'http://feeds.example/a#fragment' }, podcast('Other', 'https://feeds.example/b')]).map(row => row.title), ['One', 'Other']);
});

test('feed header evidence never reads episode locations; omitted relation means subject', t => {
  const { api } = fixture(t);
  const parsed = api.parseLocalFeedHeader('<rss><channel><title>Show &amp; More</title><description>Show summary</description><podcast:location>Gillette, Wyoming, USA</podcast:location><item><podcast:location rel="creator" country="US">Gillette, Wyoming, USA</podcast:location><description>We are based in Gillette, Wyoming.</description></item></channel></rss>');
  assert.equal(parsed.title, 'Show & More'); assert.equal(parsed.description, 'Show summary');
  assert.deepEqual(parsed.locations, [{ name: 'Gillette, Wyoming, USA', rel: 'subject', country: undefined }]);
  assert.equal(api.matchLocalFeedEvidence(podcast(), parsed, scope(api)), undefined);
  assert.deepEqual(api.parseLocalFeedHeader('<!DOCTYPE rss [<!ENTITY a "fake">]><rss><channel><description>&a;</description></channel></rss>').locations, []);
});

test('creator tags match the actual selected city and trailing state, not a city named Wyoming in New York', t => {
  const { api } = fixture(t);
  const show = podcast();
  const parse = place => api.parseLocalFeedHeader(rss('A show.', '<podcast:location rel="creator" country="US">' + place + '</podcast:location>'));
  const found = api.matchLocalFeedEvidence(show, parse('Gillette, Campbell County, Wyoming, 82716, USA'), scope(api));
  assert.equal(found.kind, 'publisher-reported'); assert.equal(found.basis, 'creator-tag'); assert.equal(found.place.city, 'Gillette');
  assert.equal(api.matchLocalFeedEvidence(show, parse('Wyoming, Wyoming County, New York, 14591, USA'), scope(api, '', 'WY')), undefined);
  assert.equal(api.matchLocalFeedEvidence(show, parse('Wyoming, USA'), scope(api)), undefined);
  assert.equal(api.matchLocalFeedEvidence(show, parse('Sheridan, Wyoming, USA'), scope(api)), undefined);
  assert.ok(api.matchLocalFeedEvidence(show, parse('Wyoming, USA'), scope(api, '')));
  assert.equal(api.matchLocalFeedEvidence(show, parse('New York, USA'), scope(api, 'New York', 'NY')), undefined);
});

test('RSS production assertions identify local shows while rejecting topical and surname-only matches', t => {
  const { api } = fixture(t), target = scope(api), show = podcast('Brian Gillette show');
  for (const description of [
    'Our podcast is based in Gillette, Wyoming.',
    'Recorded in downtown Gillette, WY, our show covers local stories.',
    'Downloadable messages given by Pastor Marty Crump and guest speakers from Family Life Church in Gillette, Wyoming, USA',
    'Weekend messages from Journey Church in Gillette, WY.',
  ]) {
    assert.equal(api.matchLocalFeedEvidence(show, api.parseLocalFeedHeader(rss(description)), target)?.kind, 'publisher-reported', description);
  }
  for (const description of [
    'National news and interviews with Brian Gillette.',
    'Our podcast is based in New York. This episode visits Gillette, Wyoming.',
    'Travel stories about Gillette, Wyoming and its community.',
    'We interview a church in Gillette, Wyoming about a national story.',
    'A community podcast based in New York discussing Gillette, Wyoming.',
    'A history of Gillette, Wyoming.',
  ]) {
    assert.equal(api.matchLocalFeedEvidence(show, api.parseLocalFeedHeader(rss(description)), target), undefined, description);
  }
  const possible = api.matchLocalFeedEvidence(show, api.parseLocalFeedHeader(rss('Community conversations for residents of Gillette, Wyoming.')), target);
  assert.equal(possible.kind, 'possible');
});

test('an explicit creator location elsewhere overrides local topic or descriptive associations', t => {
  const { api } = fixture(t);
  const feed = api.parseLocalFeedHeader(rss('Our podcast is based in Gillette, Wyoming.', '<podcast:location rel="creator" country="US">New York, New York, USA</podcast:location>'));
  assert.equal(api.matchLocalFeedEvidence(podcast(), feed, scope(api)), undefined);
});

test('real directory normalization uses US storefronts and public Index without secrets; only origin-qualified feeds survive', async t => {
  const f = fixture(t, {
    directory: url => ({ results: [record(1, 'Local show'), record(2, 'Brian Gillette Sales'), record(3, 'National news')] }),
    feed: url => url.endsWith('/1') ? rss('Our podcast is based in Gillette, Wyoming.', '<language>en-US</language>') : url.endsWith('/2') ? rss('Sales advice from Brian Gillette.') : rss('An episode about the history of Gillette, Wyoming.'),
  });
  const result = await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette' });
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].podcast.id, 'apple:1'); assert.equal(result.results[0].podcast.language, 'en-US');
  assert.equal(result.results[0].podcast.artworkUrl, 'https://art.example/1.jpg'); assert.equal(result.results[0].evidence.kind, 'publisher-reported');
  assert.equal(f.feeds.length, 3);
  const apple = f.urls.find(row => row.url.hostname === 'itunes.apple.com');
  assert.equal(apple.url.searchParams.get('country'), 'US'); assert.equal(apple.url.searchParams.get('entity'), 'podcast');
  const index = f.urls.find(row => row.url.hostname === 'api.podcastindex.org');
  assert.equal(index.url.pathname, '/search'); assert.equal(index.options.headers['X-Auth-Key'], undefined);
  assert.equal(index.options.headers.Authorization, undefined);
});

test('bundled creator assertions are retained with their actual location and date but city searches exclude state-only records', async t => {
  const f = fixture(t, {
    records: [
      { id: '100', title: 'State show', feedUrl: 'https://feeds.example/state', stateCode: 'WY', locationName: 'Wyoming, USA' },
      { id: '101', title: 'City show', feedUrl: 'https://feeds.example/city', stateCode: 'WY', city: 'Gillette', locationName: 'Gillette, Wyoming, USA' },
      { id: '102', title: 'Other city', feedUrl: 'https://feeds.example/other', stateCode: 'WY', city: 'Sheridan', locationName: 'Sheridan, Wyoming, USA' },
    ], feed: () => rss('Publisher description without a location.'),
  });
  const result = await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette' });
  assert.equal(result.results.length, 1); assert.equal(result.results[0].podcast.id, 'podcastindex:101');
  assert.equal(result.results[0].evidence.place.city, 'Gillette');
  const state = await f.api.searchLocalPodcasts({ stateCode: 'WY' });
  assert.equal(state.results.length, 3); assert.equal(state.results.find(row => row.podcast.id === 'podcastindex:100').evidence.place.city, undefined);
});

test('current feed creator tags supersede stale bundled locations on refresh', async t => {
  const f = fixture(t, {
    records: [{ id: '100', title: 'Moved show', feedUrl: 'https://feeds.example/moved', stateCode: 'WY', city: 'Gillette', locationName: 'Gillette, Wyoming, USA' }],
    feed: () => rss('A show.', '<podcast:location rel="creator" country="US">Albany, New York, USA</podcast:location>'),
  });
  assert.equal((await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette', refresh: true })).results.length, 0);
});

test('topic filtering happens after geographic qualification and searches/caches remain isolated by state and city', async t => {
  const f = fixture(t, {
    directory: () => ({ results: [record(1, 'Local gardening')] }),
    feed: () => rss('Our gardening podcast is based in Gillette, Wyoming.', '', 'Local gardening'),
  });
  const options = { stateCode: 'WY', city: 'Gillette', query: 'gardening' };
  const first = await f.api.searchLocalPodcasts(options);
  assert.equal(first.results.length, 1);
  assert.strictEqual(await f.api.searchLocalPodcasts(options), first);
  assert.equal(f.urls.length, 2);
  const elsewhere = await f.api.searchLocalPodcasts({ ...options, stateCode: 'CA' });
  assert.equal(elsewhere.results.length, 0);
  assert.equal(f.urls.length, 4); assert.equal(f.feeds.length, 1);
  const wrongTopic = await f.api.searchLocalPodcasts({ ...options, query: 'football' });
  assert.equal(wrongTopic.results.length, 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(f.writes.length > 0); assert.ok(f.writes.every(row => row.key === 'podstacker.localDiscovery.feedEvidence.v1'));
  assert.ok(f.writes.every(row => row.value.entries.length <= 100));
});

test('a cancelled local-search screen cannot cancel an identical request another screen still needs', async t => {
  const finish = [];
  const f = fixture(t, { directory: () => new Promise(resolve => finish.push(resolve)) });
  const controller = new AbortController();
  const options = { stateCode: 'WY', city: 'Gillette' };
  const leaving = f.api.searchLocalPodcasts({ ...options, signal: controller.signal });
  const continuing = f.api.searchLocalPodcasts(options);
  while (finish.length < 2) await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(leaving, { name: 'AbortError' });
  finish.forEach(resolve => resolve({ results: [record(1, 'Local show')] }));
  const result = await continuing;
  assert.equal(result.results.length, 1); assert.equal(f.urls.length, 2);
});

test('feed reads stop at the first episode and never consume an unbounded feed', async t => {
  let cancelled = false, pulls = 0;
  const f = fixture(t, {
    directory: () => ({ results: [record(1, 'Local')] }),
    feed: () => new Response(new ReadableStream({
      pull(controller) { pulls++; if (pulls === 1) controller.enqueue(new TextEncoder().encode(rss('Our podcast is based in Gillette, Wyoming.'))); else controller.enqueue(new Uint8Array(150000)); },
      cancel() { cancelled = true; },
    })),
  });
  const result = await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette' });
  assert.equal(result.results.length, 1); assert.equal(cancelled, true); assert.ok(pulls <= 2);
});

test('one directory failure preserves real qualified results and returns an explicit warning', async t => {
  const f = fixture(t, { directory: url => url.hostname === 'itunes.apple.com' ? new Response(null, { status: 503 }) : { results: [record(1, 'Local')] } });
  const result = await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette' });
  assert.equal(result.results.length, 1); assert.match(result.warnings.join(' '), /Apple Podcasts/);
});


test('independent RSS evidence survives a restart without storing directory payloads or touching user-data keys', async t => {
  const now = Date.now();
  const f = fixture(t, {
    directory: () => ({ results: [record(1, 'Directory title')] }),
    saved: { version: 1, entries: [['feeds.example/1', { until: now + 3_600_000, value: { checkedAt: now, title: 'Saved local show', description: 'Our podcast is based in Gillette, Wyoming.', locations: [] } }]] },
    feed: () => { throw new Error('Cached evidence should avoid this request'); },
  });
  const result = await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette' });
  assert.equal(result.results.length, 1); assert.equal(result.results[0].podcast.title, 'Saved local show');
  assert.equal(f.feeds.length, 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(f.writes.every(row => row.key === 'podstacker.localDiscovery.feedEvidence.v1'));
});

test('global feed concurrency remains bounded when two different places search at once', async t => {
  let active = 0, peak = 0;
  const f = fixture(t, {
    directory: url => {
      const city = url.searchParams.get('term');
      return { results: [1, 2, 3, 4].map(id => record(city + id, 'Show ' + city + id, 'https://feeds.example/' + city + '/' + id)) };
    },
    feed: async url => {
      active++; peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 5)); active--;
      return rss('Our podcast is based in ' + new URL(url).pathname.split('/')[1] + ', Wyoming.');
    },
  });
  const results = await Promise.all([
    f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette' }),
    f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Sheridan' }),
  ]);
  assert.equal(results[0].results.length, 4); assert.equal(results[1].results.length, 4);
  assert.ok(peak <= 3); assert.equal(active, 0);
});

test('leaving the only search cancels its network work and an immediate retry starts cleanly', async t => {
  let waiting = true;
  const f = fixture(t, { directory: (_url, options) => {
    if (!waiting) return { results: [record(1, 'Local')] };
    return new Promise((_resolve, reject) => { options.signal.addEventListener('abort', () => reject(new Error('cancelled native request')), { once: true }); });
  } });
  const controller = new AbortController();
  const leaving = f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette', signal: controller.signal });
  while (f.urls.length < 2) await new Promise(resolve => setImmediate(resolve));
  controller.abort(); await assert.rejects(leaving, { name: 'AbortError' });
  waiting = false;
  const retry = await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette' });
  assert.equal(retry.results.length, 1); assert.equal(f.urls.length, 4);
});

test('evidence persistence evicts old metadata after 100 feeds and never writes existing Library or download storage', async t => {
  const f = fixture(t, {
    directory: url => {
      const city = url.searchParams.get('term');
      return { results: Array.from({ length: 12 }, (_, id) => record(city + id, city + ' local ' + id, 'https://feeds.example/' + city + '/' + id)) };
    },
    feed: url => rss('Our podcast is based in ' + new URL(url).pathname.split('/')[1] + ', Wyoming.'),
  });
  for (let n = 0; n < 9; n++) assert.equal((await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'City' + n })).results.length, 12);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.feeds.length, 108);
  assert.equal(f.writes.at(-1).value.entries.length, 100);
  assert.ok(f.writes.every(row => row.value.entries.length <= 100 && row.key === 'podstacker.localDiscovery.feedEvidence.v1'));
});


test('statewide RSS discovery recognizes real city/state production assertions without accepting a different origin', t => {
  const { api } = fixture(t), state = scope(api, '');
  const samples = [
    { publisher: 'Gillette Public Access Television', description: "Let's Talk Gillette is an informational podcast designed to inform listeners on topics of interest relating to the City of Gillette, Wyoming, produced by Gillette Public Access Television. For more information visit the city website." },
    { publisher: 'Family Life Church', description: 'Downloadable messages given by Pastor Marty Crump and guest speakers from Family Life Church in Gillette, Wyoming, USA' },
    { publisher: 'Journey Church Gillette', description: 'Weekend messages from Journey Church in Gillette, WY.' },
    { publisher: 'Local show', description: 'Our podcast is based in Gillette, Wyoming.' },
  ];
  for (const sample of samples) {
    const feed = api.parseLocalFeedHeader(rss(sample.description)); feed.publisher = sample.publisher;
    assert.equal(api.matchLocalFeedEvidence(podcast(), feed, state)?.kind, 'publisher-reported', sample.description);
  }
  for (const description of ['Our podcast is based in New York. This episode covers Wyoming.', 'Our show is based in New York, discussing Wyoming and its communities.', 'We are based in New York and cover local Wyoming news.']) {
    assert.equal(api.matchLocalFeedEvidence(podcast(), api.parseLocalFeedHeader(rss(description)), state), undefined, description);
  }
});

test('a large location snapshot never starves live-only local shows of the bounded feed checks', async t => {
  const records = Array.from({ length: 30 }, (_, id) => ({ id: String(100 + id), title: 'Indexed ' + id, feedUrl: 'https://feeds.example/indexed/' + id, stateCode: 'WY', city: 'Gillette', locationName: 'Gillette, Wyoming, USA' }));
  const f = fixture(t, { records, directory: () => ({ results: [record(1, 'Live-only show')] }) });
  const result = await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette' });
  assert.ok(result.results.some(row => row.podcast.id === 'apple:1'));
  assert.equal(f.feeds.length, 12); assert.match(result.warnings.join(' '), /12 candidate feeds/);
});


test('a city-discovered RSS show is immediately reused by a previously cached statewide search without more feed requests', async t => {
  const f = fixture(t, {
    directory: url => ({ results: url.searchParams.get('term') === 'Gillette' ? [record(1, 'A local show')] : [] }),
    feed: () => rss('Our gardening podcast is based in Gillette, Wyoming.', '', 'Gillette gardening'),
  });
  const stateOptions = { stateCode: 'WY' };
  assert.equal((await f.api.searchLocalPodcasts(stateOptions)).results.length, 0);
  const city = await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette' });
  assert.equal(city.results.length, 1);
  const statewide = await f.api.searchLocalPodcasts(stateOptions);
  assert.equal(statewide.results.length, 1); assert.equal(statewide.results[0].podcast.id, city.results[0].podcast.id);
  assert.equal(statewide.results[0].evidence.place.city, undefined);
  assert.equal(f.urls.length, 4); assert.equal(f.feeds.length, 1);
  assert.equal((await f.api.searchLocalPodcasts({ stateCode: 'CA' })).results.length, 0);
  assert.equal((await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Sheridan' })).results.length, 0);
  assert.equal((await f.api.searchLocalPodcasts({ stateCode: 'WY', query: 'gardening' })).results.length, 1);
  assert.equal((await f.api.searchLocalPodcasts({ stateCode: 'WY', query: 'football' })).results.length, 0);
  assert.equal(f.feeds.length, 1);
});

test('saved RSS identity reconstructs an origin-qualified show after restart without persisting directory payloads', async t => {
  let saved;
  await t.test('collect independently fetched header and minimum identity', async child => {
    const f = fixture(child, {
      directory: () => ({ results: [record(42, 'Directory-only title')] }),
      feed: () => rss('Our podcast is based in Gillette, Wyoming.', '<language>en-US</language>', 'RSS origin show'),
    });
    await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette' });
    await new Promise(resolve => setImmediate(resolve));
    saved = f.writes.at(-1).value;
    const header = saved.entries[0][1].value;
    assert.equal(header.podcastId, 'apple:42'); assert.equal(header.feedUrl, 'https://feeds.example/42');
    assert.equal(header.source, 'apple'); assert.equal(header.title, 'RSS origin show');
    assert.equal(JSON.stringify(saved).includes('Directory-only title'), false);
  });
  await t.test('find cached city show while browsing its state after restart', async child => {
    const f = fixture(child, { saved, feed: () => { throw Error('No feed lookup is needed'); } });
    const result = await f.api.searchLocalPodcasts({ stateCode: 'WY' });
    assert.equal(result.results.length, 1); assert.equal(result.results[0].podcast.id, 'apple:42');
    assert.equal(result.results[0].podcast.title, 'RSS origin show'); assert.equal(f.feeds.length, 0);
    assert.equal((await f.api.searchLocalPodcasts({ stateCode: 'CA' })).results.length, 0);
  });
});

test('hydration rejects unsafe or mismatched remembered feed identity and ignores expired evidence', async t => {
  const now = Date.now(), base = { checkedAt: now, title: 'RSS show', description: 'Our podcast is based in Gillette, Wyoming.', locations: [], podcastId: 'apple:1', source: 'apple' };
  const f = fixture(t, { saved: { version: 1, entries: [
    ['127.0.0.1/feed', { until: now + 3_600_000, value: { ...base, feedUrl: 'http://127.0.0.1/feed' } }],
    ['feeds.example/mismatched', { until: now + 3_600_000, value: { ...base, feedUrl: 'https://feeds.example/another' } }],
    ['feeds.example/expired', { until: now - 1, value: { ...base, feedUrl: 'https://feeds.example/expired' } }],
  ] } });
  assert.equal((await f.api.searchLocalPodcasts({ stateCode: 'WY' })).results.length, 0);
  assert.equal(f.feeds.length, 0);
});


test('public Index compatibility IDs cannot collide with Apple rows from a different feed', async t => {
  const f = fixture(t, { directory: url => ({ results: [record(55, 'A local show', url.hostname === 'itunes.apple.com' ? 'https://feeds.example/apple-show' : 'https://feeds.example/index-show')] }) });
  const result = await f.api.searchLocalPodcasts({ stateCode: 'WY', city: 'Gillette' });
  assert.deepEqual(new Set(result.results.map(row => row.podcast.id)), new Set(['apple:55', 'podcastindex:search:55']));
  assert.equal(result.results.find(row => row.podcast.id === 'podcastindex:search:55').podcast.source, 'podcastindex');
});

test('local-looking publisher types plus topical city mentions do not establish production origin', t => {
  const { api } = fixture(t), target=scope(api);
  for (const [publisher, description] of [
    ['National Community Radio', 'Produced by National Community Radio. This episode discusses Gillette, Wyoming.'],
    ['Example Church', 'Produced by Example Church. Interviews about Gillette, Wyoming.'],
    ['Gillette Community Radio', 'Produced by Gillette Community Radio. This episode discusses Gillette, Wyoming.'],
  ]) {
    const feed={...api.parseLocalFeedHeader(rss(description)),publisher};
    assert.equal(api.matchLocalFeedEvidence({...podcast(),publisher},feed,target),undefined,publisher);
  }
  const publisher='Gillette Public Access Television';
  const description="Let's Talk Gillette is an informational podcast designed to inform listeners on topics of interest relating to the City of Gillette, Wyoming, produced by Gillette Public Access Television.";
  const feed={...api.parseLocalFeedHeader(rss(description)),publisher};
  assert.equal(api.matchLocalFeedEvidence({...podcast(),publisher},feed,target)?.kind,'publisher-reported');
  assert.equal(api.matchLocalFeedEvidence({...podcast(),publisher},feed,scope(api,'','WY'))?.kind,'publisher-reported');
});
