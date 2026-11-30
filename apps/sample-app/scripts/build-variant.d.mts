export interface VariantFile {
  /** Path relative to apps/sample-app, with forward slashes. */
  path: string;
  status: 'added' | 'modified';
}

export interface VariantBuild {
  name: string;
  outDir: string;
  files: VariantFile[];
}

export const appDir: string;
export const variantsDir: string;

export function buildVariant(name: string, outDir: string): Promise<VariantBuild>;
export function listVariants(): Promise<string[]>;
