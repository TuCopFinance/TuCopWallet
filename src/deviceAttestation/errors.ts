export class DeviceCheckUnsupportedError extends Error {
  constructor() {
    super('device check is not supported on this phone')
    this.name = 'DeviceCheckUnsupportedError'
  }
}
