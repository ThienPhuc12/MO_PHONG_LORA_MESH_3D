/** LoRaMesher LinkQualityStats. Each local CONTROL round has a single receive bit. */
export class LinkQuality {
  private ewma = 64
  private received = 0
  private expected = 0
  private previous?: number
  private remote = 0
  private readonly window: number[] = []
  missed = 0

  // LinkQualityStats defaults to 77. NetworkService truncates the configured float to uint8_t.
  constructor(private readonly alpha = 77) {}

  get local() {
    if (this.window.length < 16) return this.ewma
    return Math.floor((this.window.reduce((sum, bit) => sum + bit, 0) * 255) / 16)
  }
  get advertised() {
    return this.received >= 3 ? this.local : 0
  }
  get trusted() {
    return this.received >= 3 && this.remote > 0
  }

  private quality() {
    if (this.received < 3) {
      const cap = Math.min(this.remote || 64, 64)
      return this.expected > this.received + 1 ? Math.min(cap, this.ewma) : cap
    }
    if (!this.remote) return 1
    const local = this.local
    return Math.floor((7 * Math.min(local, this.remote) + 3 * Math.floor((local + this.remote) / 2)) / 10)
  }

  /** Close elapsed rounds even if the neighbor never returns. */
  close(round: number) {
    if (this.previous === undefined || round <= this.previous) return
    const count = round - this.previous
    this.previous = round
    this.missed += count
    this.expected += count
    for (let i = 0; i < Math.min(count, 16); i++) {
      this.window.push(0)
      this.ewma = Math.floor(((256 - this.alpha) * this.ewma) / 256)
    }
    if (this.window.length > 16) this.window.splice(0, this.window.length - 16)
    if (this.expected >= 5) return this.quality()
  }

  receive(round: number, remote: number) {
    this.close(round - 1)
    if (this.previous !== round) {
      this.expected++
      this.window.push(1)
      if (this.window.length > 16) this.window.shift()
    } else this.window[this.window.length - 1] = 1
    this.previous = round
    this.received++
    this.remote = remote
    this.missed = 0
    this.ewma = Math.floor((this.alpha * 255 + (256 - this.alpha) * this.ewma) / 256)
    return this.quality()
  }
}
