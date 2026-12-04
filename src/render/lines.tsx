import { Box, Text } from "ink";
import { parseAnsi } from "./ansi.ts";

/** ANSI-styled lines (pi-tui's output) drawn as Ink rows, one per line, cut at the block's width. */
export function AnsiLines({ lines }: { lines: string[] }) {
  return (
    <Box flexDirection="column">
      {lines.map((line, i) => {
        const spans = parseAnsi(line);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
          <Text key={i} wrap="truncate">
            {spans.length
              ? spans.map(({ text, ...style }, j) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: spans are positional
                  <Text key={j} {...style}>
                    {text}
                  </Text>
                ))
              : " "}
          </Text>
        );
      })}
    </Box>
  );
}
