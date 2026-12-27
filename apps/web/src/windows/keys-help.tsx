import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useOwner } from "@/app/context";
import { Kbd } from "@/components/ui/kbd";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { keyOf } from "@/app/status";
import { DETAILS_KEY, MONEY_KEYS, TAB_KEYS, TEST_KEYS, TOUR_KEY } from "@/terminal/keys";

const TESTS = ["break", "crash", "kill"] as const;

const groups = (live: boolean) => [
  { name: "Go to", rows: TAB_KEYS },
  { name: "Safety tests, on the Dashboard", rows: TEST_KEYS.filter((_, place) => keyOf(TESTS[place]!, live)) },
  { name: "Your money", rows: MONEY_KEYS },
  { name: "Anywhere", rows: [{ key: "Ctrl K", name: "Every command" }, DETAILS_KEY, { key: TOUR_KEY.key, name: "Take the tour" }, { key: "?", name: "This list" }, { key: "Esc", name: "Close a window, or leave a field" }] },
];

export function KeysHelp() {
  const { live } = useOwner();
  return (
    <>
      <DialogHeader>
        <DialogTitle>Keys</DialogTitle>
        <DialogDescription>One letter each. They wait while you type in a field.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
        {groups(live).map(({ name, rows }) => (
          <section key={name}>
            <h3 className="mb-1 text-base font-semibold">{name}</h3>
            <Table>
              <TableBody>
                {rows.map(({ key, name: what }) => (
                  <TableRow key={key} className="border-0">
                    <TableCell className="w-16 px-0 py-1 align-top"><Kbd>{key}</Kbd></TableCell>
                    <TableCell className="px-0 py-1 whitespace-normal">{what}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        ))}
      </div>
    </>
  );
}
