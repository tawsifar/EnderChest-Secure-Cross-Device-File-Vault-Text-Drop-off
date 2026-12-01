// Room code generation and strength checks. Browser + server, import-free.

const WORDS = (
  'amber anvil apple arrow ash aspen aurora autumn badger bamboo banner basalt beacon bear beetle birch bison ' +
  'blaze bloom boulder bramble breeze brick bridge brook cactus candle canyon cape cedar cellar chalk cherry ' +
  'cinder citrus cliff clover cobalt comet coral cosmos cotton crane creek crystal cypress dagger dawn delta ' +
  'desert dew dolphin dove dragon drift dune dusk eagle echo ember emerald falcon fern ferry fig finch fjord ' +
  'flame flint forest fossil fox frost galaxy garnet gazelle geyser ginger glacier glade glow golem granite ' +
  'grove gull harbor hare hawk hazel heron hollow honey horizon iris island ivory ivy jade jaguar jasper ' +
  'jungle juniper kelp kestrel kettle koala lagoon lantern larch lava lemon lichen lily lime linen lotus ' +
  'lynx magma mango maple marble marsh meadow mesa meteor mint mist moss moth nebula nectar nimbus north ' +
  'oak oasis ocean olive onyx opal orbit orchid osprey otter owl panda panther pearl pebble pepper petal ' +
  'pine planet plum polar pond poppy prairie prism puffin quail quartz quill rain raven reef ridge river ' +
  'robin rocket rose ruby rune saffron sage salmon sand sapphire satin shadow shell sierra silver sky slate ' +
  'snow sparrow spruce star stone storm summit sun swan thistle thunder tide tiger timber topaz torch ' +
  'tulip tundra valley vapor velvet violet walnut wave willow wind winter wolf wren yarrow zephyr zinc'
).split(' ');

const COMMON = new Set([
  'test', 'test123', 'password', 'qwerty', 'abc123', 'notes', 'files', 'share', 'hello', 'secret', 'admin',
  'chest', 'enderchest', 'room', 'demo', 'temp', '123456', '1234567', '12345678', 'letmein', 'welcome',
]);

function randomInt(max: number) {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / max) * max; // reject to avoid modulo bias
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % max;
}

/** Four random words plus two digits, about 38 bits of entropy. */
export function generateCode() {
  const words = Array.from({ length: 4 }, () => WORDS[randomInt(WORDS.length)]);
  return `${words.join('-')}-${String(randomInt(100)).padStart(2, '0')}`;
}

export function generatePin() {
  return String(randomInt(1_000_000)).padStart(6, '0');
}

export function normalizeCode(code: string) {
  return code.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/-+/g, '-');
}

export type Strength = 'weak' | 'fair' | 'strong';

export function codeStrength(code: string): Strength {
  const c = normalizeCode(code);
  if (c.length < 10 || COMMON.has(c) || /^\d+$/.test(c) || /^(.)\1+$/.test(c)) return 'weak';
  return c.length >= 16 || (c.length >= 12 && /\d/.test(c) && /[a-z]/.test(c)) ? 'strong' : 'fair';
}

export const WORD_COUNT = WORDS.length;
