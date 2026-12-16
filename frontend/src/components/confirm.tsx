import { type ReactNode, useState } from 'react';
import { Button, type ButtonProps } from './ui/button';
import { Dialog, DialogClose, DialogContent, DialogTrigger } from './ui/dialog';

/** For actions that cannot be undone. The button names the action, never just "OK". */
export function Confirm({ trigger, title, description, action, onConfirm, variant = 'destructive' }: {
  trigger: ReactNode; title: string; description: ReactNode; action: string; onConfirm: () => void; variant?: ButtonProps['variant'];
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent title={title} description={description}>
        <div className="flex justify-end gap-2">
          <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
          <Button variant={variant} onClick={() => { setOpen(false); onConfirm(); }}>{action}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
