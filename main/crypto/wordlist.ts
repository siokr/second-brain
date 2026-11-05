/**
 * 恢复码词表（D31 偏好 3：12 个词，从 256 词里取）。
 *
 * ## 为什么是 256 个词、12 个词
 *
 * 256 = 2^8，所以**一个词正好编码一个字节**，编解码不需要位运算，不容易写错。
 * 12 个词 = 96 bit；其中 11 个字节是数据（88 bit 熵），第 12 个词是校验字节。
 * 88 bit 熵意味着暴力猜恢复码需要 2^88 次尝试——比穷举主密码还难，
 * 所以恢复码的安全性足够，不需要再叠一层慢 KDF 来撑强度。
 *
 * ## 为什么校验字节是必须的（不是可选的讲究）
 *
 * 用户对恢复码的原话是「抄错一次就永久丢数据」。没有校验字节时，
 * 抄错一个词的表现是「解不开」，用户**无法判断**是自己抄错了还是数据损坏了，
 * 也就不知道该重抄还是该找备份。
 * 有了校验字节，抄错能立刻被指出「校验位对不上，请逐词核对」，
 * 与「数据损坏」区分开。8 bit 校验能挡住 255/256 的抄错。
 *
 * ## 选词标准
 *
 * 1. **3–8 个字母、全小写**：长了抄着累，短了容易撞
 * 2. **无重复**：同形词 = 抄对了也可能解不开
 * 3. **避开形近/同音对**：不用 to/too/two、there/their、cat/cats（单复数）
 * 4. **首字母分散**：26 个字母都有词，抄错时用户能按首字母快速定位
 *
 * 词表**冻结**：一旦有真实恢复码，改词表会让所有已抄下的恢复码失效。
 * `check-crypto-guards.mjs` 会校验这里的词数与唯一性。
 */

/** 必须是 256 个，且互不相同。改动前先读本文件顶部「词表冻结」。 */
export const WORDS: readonly string[] = [
  // A
  'able', 'about', 'above', 'accept', 'access', 'across', 'action', 'active', 'actual', 'adapt', 'admit',
  // B
  'bacon', 'badge', 'balance', 'bamboo', 'basic', 'battle', 'beach', 'begin', 'being', 'beyond', 'bicycle',
  // C
  'cabin', 'cable', 'camel', 'camera', 'candy', 'canvas', 'cargo', 'carpet', 'castle', 'casual', 'cereal',
  // D
  'daily', 'dance', 'danger', 'dark', 'data', 'deal', 'debate', 'decide', 'degree', 'deliver', 'dolphin',
  // E
  'eagle', 'early', 'earth', 'easy', 'edge', 'effect', 'effort', 'eight', 'either', 'elbow', 'eleven',
  // F
  'fabric', 'factor', 'fairly', 'faith', 'false', 'family', 'famous', 'fancy', 'farmer', 'father', 'feather',
  // G
  'galaxy', 'garden', 'garlic', 'gather', 'gentle', 'giant', 'gift', 'ginger', 'given', 'glacier', 'gospel',
  // H
  'habit', 'hammer', 'handle', 'happy', 'harbor', 'harvest', 'health', 'heart', 'heavy', 'height', 'helmet',
  // I
  'idea', 'ideal', 'ignore', 'image', 'impact', 'import', 'income', 'indeed', 'inform', 'inside', 'insect',
  // J
  'jacket', 'jargon', 'jelly', 'jersey', 'jolly', 'jungle', 'junior', 'justice', 'jasmine', 'jigsaw',
  // K
  'kangaroo', 'keeper', 'kernel', 'kettle', 'kidney', 'kitchen', 'knight', 'koala', 'kayak', 'kiosk',
  // L
  'label', 'labor', 'ladder', 'lagoon', 'lament', 'lamp', 'landing', 'laptop', 'large', 'later', 'lemon',
  // M
  'machine', 'magic', 'magnet', 'mailing', 'major', 'manage', 'manner', 'marble', 'market', 'master', 'meadow',
  // N
  'narrow', 'nation', 'native', 'nature', 'nearby', 'needle', 'nephew', 'nickel', 'night', 'noble', 'normal',
  // O
  'object', 'ocean', 'office', 'often', 'olive', 'onion', 'orange', 'orbit', 'orchard', 'oxygen',
  // P
  'packet', 'palace', 'palm', 'panel', 'parade', 'parent', 'park', 'party', 'patent', 'pattern', 'pepper',
  // Q
  'quarter', 'queen', 'query', 'quiet', 'quilt', 'quota', 'quiver', 'quokka', 'quasar',
  // R
  'rabbit', 'radar', 'radio', 'railway', 'random', 'rapid', 'rather', 'reason', 'recipe', 'record', 'ribbon',
  // S
  'sailor', 'sample', 'sandal', 'sapphire', 'scarf', 'school', 'science', 'script', 'season', 'second', 'secret',
  // T
  'table', 'tailor', 'talent', 'target', 'tavern', 'teacher', 'temple', 'tennis', 'theory', 'timber', 'tissue',
  // U
  'umbrella', 'uncle', 'uniform', 'unique', 'unit', 'upper', 'urban', 'useful', 'utopia', 'utensil',
  // V
  'vacant', 'valley', 'value', 'vanilla', 'vendor', 'victory', 'village', 'violet', 'violin', 'voyage',
  // W
  'wagon', 'walnut', 'wander', 'warm', 'washing', 'water', 'wealth', 'weather', 'window', 'winter', 'wisdom',
  // X
  'xenon', 'xray',
  // Y
  'yacht', 'yard', 'yellow', 'young',
  // Z
  'zebra', 'zenith', 'zero', 'zinc'
]

/** 每个词的数据字节数（256 词 = 1 字节） */
export const BYTES_PER_WORD = 1

/**
 * 词表指纹（sha256(词序列)[:16]）。
 *
 * **改词表必须同时改这一行**，这是刻意的摩擦：
 * 一旦有用户抄下恢复码，换词/改顺序/加减词会让**所有**已抄的恢复码同时失效，
 * 而用户毫无察觉——他抄的每个词都「看着没问题」，只是解不开。
 * `check-crypto-guards.mjs` 规则 7 会比对这里的值与实际词表，
 * 不一致就报错，并提醒「这会让已抄的恢复码全部失效」。
 */
export const RECOVERY_WORDLIST_FROZEN = '5d26682ebec84fc4'

/** 词数常量，测试与守卫都引用它 */
export const WORD_COUNT = 256

/** 恢复码词数（D31 偏好 3） */
export const RECOVERY_WORDS = 12

/** 词 → 字节。构建一次，O(1) 查词 */
export const WORD_INDEX: ReadonlyMap<string, number> = new Map(
  WORDS.map((word, index) => [word, index])
)
