/**
 * Like `jest.Mocked<T>`, but its members are plain mock properties instead of
 * class methods, so `expect(service.method)` satisfies `unbound-method`.
 */
export type MockedMethods<T> = {
  [K in `${keyof T & string}`]: K extends keyof T
    ? T[K] extends (...args: infer A) => infer R
      ? jest.Mock<R, A>
      : T[K]
    : never;
};
