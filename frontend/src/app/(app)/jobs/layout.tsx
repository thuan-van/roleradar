import { DismissNotice } from "./dismiss-notice";

/** Keeps the "Dismissed · Undo" notice on screen while the list under it changes. */
export default function JobsLayout({ children }: { children: React.ReactNode }) {
  return <DismissNotice>{children}</DismissNotice>;
}
