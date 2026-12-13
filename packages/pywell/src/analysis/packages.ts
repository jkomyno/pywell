// Offer an install only for these import names. Package names often differ from import names, and guessing
// could select an unrelated package. Pins match the Pyodide 314.0.2 index and the registered Torch wheel.
const requirements = new Map<string, string>([
  ['PIL', 'pillow==12.2.0'],
  ['bs4', 'beautifulsoup4==4.14.3'],
  ['cv2', 'opencv-python==4.11.0.86'],
  ['dateutil', 'python-dateutil==2.9.0.post0'],
  ['jinja2', 'jinja2==3.1.6'],
  ['lxml', 'lxml==6.0.2'],
  ['matplotlib', 'matplotlib==3.10.8'],
  ['networkx', 'networkx==3.6.1'],
  ['numpy', 'numpy==2.4.3'],
  ['pandas', 'pandas==3.0.2'],
  ['pydantic', 'pydantic==2.12.5'],
  ['requests', 'requests==2.33.1'],
  ['scipy', 'scipy==1.18.0'],
  ['skimage', 'scikit-image==0.25.2'],
  ['sklearn', 'scikit-learn==1.8.0'],
  ['statsmodels', 'statsmodels==0.14.6'],
  ['sympy', 'sympy==1.14.0'],
  ['torch', 'torch==2.13.0+pyodide314.0.2.r7'],
  ['yaml', 'pyyaml==6.0.3'],
])

/** Import names with a known requirement. */
export const knownModules: readonly string[] = [...requirements.keys()]

/** Pinned requirement for a module such as `sklearn.svm`. Names must match exactly, including case. */
export function requirementFor(module: string): string | undefined {
  return requirements.get(module.split('.')[0])
}
