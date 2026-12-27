declare namespace NodeJS {
  interface ReadableStream {
    on(event: string, listener: (...args: unknown[]) => void): this;
  }
  interface WritableStream {
    write(chunk: string): boolean;
  }
}

declare const process: {
  env: Record<string, string | undefined>;
  argv: string[];
  stdin: NodeJS.ReadableStream;
  stdout: NodeJS.WritableStream;
};

declare module 'node:readline' {
  export function createInterface(options: {
    input: NodeJS.ReadableStream;
    crlfDelay?: number;
  }): {
    on(event: 'line', listener: (line: string) => void): void;
  };
}

declare module 'node:url' {
  export function pathToFileURL(path: string): URL;
}
