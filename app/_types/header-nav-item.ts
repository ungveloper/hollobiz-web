export type NavItem = {
  label: string;
  href: string;
  isAvailable: boolean;
  children?: readonly NavItem[];
};
