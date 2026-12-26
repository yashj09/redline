import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { DRILL_KEYS, MONEY_KEYS, TAB_KEYS } from "@/terminal/keys";

const GROUPS = [
  { name: "Go to", rows: TAB_KEYS },
  { name: "Drills", rows: DRILL_KEYS },
  { name: "Your money", rows: MONEY_KEYS },
  { name: "Anywhere", rows: [{ key: "Ctrl K", name: "Every command" }, { key: "?", name: "This list" }, { key: "Esc", name: "Close a window, or leave a field" }] },
] as const;

export function KeysHelp() {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Keys</DialogTitle>
        <DialogDescription>One letter each. They wait while you type in a field.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
        {GROUPS.map(({ name, rows }) => (
          <section key={name}>
            <h3 className="mb-1 font-bold">{name}</h3>
            <Table>
              <TableBody>
                {rows.map(({ key, name: what }) => (
                  <TableRow key={key} className="border-0">
                    <TableCell className="w-16 px-0 py-0.75 align-top"><kbd className="font-bold text-brake">{key}</kbd></TableCell>
                    <TableCell className="px-0 py-0.75 whitespace-normal">{what}</TableCell>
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
