/** Let a partial module answer for the names that it leaves out. */
export const open = 'def __getattr__(name: str) -> Any: ...\n'

/** A module without any known names. */
export const openModule: string = 'from typing import Any\n' + open

/** Class body lines for arithmetic, bitwise operations and elementwise comparisons. */
export function operators(result: string): string {
  const arithmetic = 'add sub mul truediv floordiv mod pow matmul and or xor lshift rshift'.split(' ')
  const binary = [...arithmetic, ...arithmetic.map((name) => 'r' + name), ...'eq ne lt le gt ge'.split(' ')]
  return [
    ...binary.map((name) => {
      const modulo = name === 'pow' || name === 'rpow' ? ', modulo: Any = None' : ''
      // Equality on arrays and tensors deliberately returns an elementwise result instead of object.__eq__'s bool.
      const elementwise = result !== 'Any' && (name === 'eq' || name === 'ne')
      const note = elementwise ? '  # type: ignore' : ''
      return `    def __${name}__(self, other: Any${modulo}, /) -> ${result}: ...${note}\n`
    }),
    ...['neg', 'pos', 'abs', 'invert'].map((name) => `    def __${name}__(self) -> ${result}: ...\n`),
  ].join('')
}

/** Declare several functions or methods that share one signature. */
export function each(names: string, declare: (name: string) => string): string {
  return names
    .split(/\s+/)
    .map((name) => declare(name) + '\n')
    .join('')
}
