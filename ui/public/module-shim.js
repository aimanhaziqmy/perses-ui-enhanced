(function () {
  var origDefineProperty = Object.defineProperty;
  Object.defineProperty = function (target, prop, descriptor) {
    if (
      prop === Symbol.toStringTag &&
      descriptor &&
      descriptor.value === 'Module' &&
      target &&
      (typeof target === 'object' || typeof target === 'function') &&
      !Object.prototype.hasOwnProperty.call(target, '__esModule')
    ) {
      try {
        origDefineProperty(target, '__esModule', {
          value: true,
          enumerable: false,
          configurable: true,
        });
      } catch (_) {
        // Ignore non-extensible targets
      }
    }
    return origDefineProperty.call(Object, target, prop, descriptor);
  };
})();
