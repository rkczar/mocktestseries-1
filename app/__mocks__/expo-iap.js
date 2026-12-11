// Store billing stand-in for Jest (root __mocks__ auto-mocks the node module). Tests drive the listeners.
const listeners = { update: [], error: [] };
module.exports = {
  ErrorCode: { UserCancelled: 'user-cancelled' },
  initConnection: jest.fn(async () => true),
  endConnection: jest.fn(async () => true),
  fetchProducts: jest.fn(async () => []),
  getAvailablePurchases: jest.fn(async () => []),
  requestPurchase: jest.fn(async () => null),
  finishTransaction: jest.fn(async () => undefined),
  purchaseUpdatedListener: jest.fn((fn) => (listeners.update.push(fn), { remove: () => listeners.update.splice(listeners.update.indexOf(fn), 1) })),
  purchaseErrorListener: jest.fn((fn) => (listeners.error.push(fn), { remove: () => listeners.error.splice(listeners.error.indexOf(fn), 1) })),
  __emitPurchase: (p) => listeners.update.forEach((fn) => fn(p)),
  __emitError: (e) => listeners.error.forEach((fn) => fn(e)),
};
