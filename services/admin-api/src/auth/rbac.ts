export type AdminPermission =
  | 'dashboard:read'
  | 'brands:read'
  | 'brands:write'
  | 'creators:read'
  | 'creators:write'
  | 'bookings:read'
  | 'bookings:write'
  | 'staff:read'
  | 'staff:invite'
  | 'staff:approve'
  | 'staff:manage'
  | 'finance:read'
  | 'finance:reconcile'
  | 'finance:approve'
  | 'disputes:read'
  | 'disputes:propose'
  | 'disputes:approve'
  | 'support:read'
  | 'support:write'
  | 'audit:read'
  | 't3:reveal'
  | 'security:read';

export interface RoleDefinition {
  role: string;
  label: string;
  description: string;
  privileged: boolean;
  requiresHardwareKey: boolean;
  incompatibleWith: string[];
  permissions: AdminPermission[];
}

export const ROLE_CATALOG: Record<string, RoleDefinition> = {
  SUPER_ADMIN: {
    role: 'SUPER_ADMIN',
    label: 'Super Admin',
    description:
      'Full operational visibility, staff & role governance, policy approval, and audited T3 reveal. Cannot self-approve privileged grants or approve own money requests.',
    privileged: true,
    requiresHardwareKey: true,
    incompatibleWith: [],
    permissions: [
      'dashboard:read',
      'brands:read',
      'brands:write',
      'creators:read',
      'creators:write',
      'bookings:read',
      'bookings:write',
      'staff:read',
      'staff:invite',
      'staff:approve',
      'staff:manage',
      'finance:read',
      'finance:reconcile',
      'disputes:read',
      'disputes:propose',
      'disputes:approve',
      'support:read',
      'support:write',
      'audit:read',
      't3:reveal',
      'security:read',
    ],
  },
  PLATFORM_ADMIN: {
    role: 'PLATFORM_ADMIN',
    label: 'Platform Admin',
    description:
      'Manages brand and creator account statuses, operational investigations, and escalations. Cannot manage staff roles or reveal T3 documents.',
    privileged: true,
    requiresHardwareKey: false,
    incompatibleWith: [],
    permissions: [
      'dashboard:read',
      'brands:read',
      'brands:write',
      'creators:read',
      'creators:write',
      'bookings:read',
      'bookings:write',
      'disputes:read',
      'disputes:propose',
      'disputes:approve',
      'support:read',
      'support:write',
      'audit:read',
      'security:read',
    ],
  },
  VERIFICATION_REVIEWER: {
    role: 'VERIFICATION_REVIEWER',
    label: 'Verification Reviewer',
    description:
      'Reviews brand onboarding and creator verification submissions. Cannot access finance or staff management.',
    privileged: false,
    requiresHardwareKey: false,
    incompatibleWith: [],
    permissions: ['dashboard:read', 'brands:read', 'brands:write', 'creators:read', 'creators:write', 'security:read'],
  },
  VERIFICATION_LEAD: {
    role: 'VERIFICATION_LEAD',
    label: 'Verification Lead',
    description:
      'Handles high-risk verification escalations, QA re-reviews, and authorized T3 evidence reveals.',
    privileged: true,
    requiresHardwareKey: false,
    incompatibleWith: [],
    permissions: [
      'dashboard:read',
      'brands:read',
      'brands:write',
      'creators:read',
      'creators:write',
      't3:reveal',
      'audit:read',
      'security:read',
    ],
  },
  FINANCE_OPERATOR: {
    role: 'FINANCE_OPERATOR',
    label: 'Finance Operator',
    description:
      'Reconciles provider payments and raises refund/release/payout requests. Incompatible with Finance Approver.',
    privileged: true,
    requiresHardwareKey: true,
    incompatibleWith: ['FINANCE_APPROVER'],
    permissions: ['dashboard:read', 'brands:read', 'creators:read', 'bookings:read', 'bookings:write', 'finance:read', 'finance:reconcile', 'security:read'],
  },
  FINANCE_APPROVER: {
    role: 'FINANCE_APPROVER',
    label: 'Finance Approver',
    description:
      'Approves or rejects refund, release, and payout requests raised by Finance Operators. Incompatible with Finance Operator.',
    privileged: true,
    requiresHardwareKey: true,
    incompatibleWith: ['FINANCE_OPERATOR'],
    permissions: ['dashboard:read', 'brands:read', 'creators:read', 'bookings:read', 'finance:read', 'finance:approve', 'audit:read', 'security:read'],
  },
  SUPPORT_AGENT: {
    role: 'SUPPORT_AGENT',
    label: 'Support Agent',
    description:
      'Reads masked brand and creator summaries to assist with support inquiries. Cannot modify account statuses or view finance/staff.',
    privileged: false,
    requiresHardwareKey: false,
    incompatibleWith: [],
    permissions: ['dashboard:read', 'brands:read', 'creators:read', 'bookings:read', 'bookings:write', 'disputes:read', 'disputes:propose', 'support:read', 'support:write', 'security:read'],
  },
  BREAK_GLASS: {
    role: 'BREAK_GLASS',
    label: 'Break-Glass Emergency',
    description:
      'Time-boxed emergency custodian role for disaster recovery.',
    privileged: true,
    requiresHardwareKey: false,
    incompatibleWith: [],
    permissions: [
      'dashboard:read',
      'brands:read',
      'creators:read',
      'bookings:read',
      'staff:read',
      'disputes:read',
      'audit:read',
      'security:read',
    ],
  },
};

export function getPermissionsForRole(role: string): AdminPermission[] {
  const def = ROLE_CATALOG[role.toUpperCase()];
  return def ? [...def.permissions] : ['dashboard:read', 'security:read'];
}

export function hasPermission(role: string, permission: AdminPermission): boolean {
  return getPermissionsForRole(role).includes(permission);
}

export function getNavGroupsForRole(role: string) {
  const perms = new Set(getPermissionsForRole(role));
  return [
    {
      group: 'Overview',
      items: [
        { label: 'Dashboard', href: '/', available: true, visible: perms.has('dashboard:read') },
        { label: 'My Work Queue', href: '/verification?view=assigned', available: true, visible: perms.has('brands:read') || perms.has('creators:read') },
      ],
    },
    {
      group: 'Accounts',
      items: [
        { label: 'Brands', href: '/brands', available: true, visible: perms.has('brands:read') },
        { label: 'Creators', href: '/creators', available: true, visible: perms.has('creators:read') },
        { label: 'Verification Queue', href: '/verification', available: true, visible: perms.has('brands:read') || perms.has('creators:read') },
      ],
    },
    {
      group: 'Marketplace',
      items: [
        { label: 'Campaigns', href: '/marketplace/campaigns', available: false, visible: perms.has('brands:read') },
        { label: 'Offers & Bookings', href: '/marketplace/bookings', available: true, visible: perms.has('bookings:read') },
        { label: 'Agreements', href: '/marketplace/agreements', available: false, visible: perms.has('brands:read') },
        { label: 'Deliverables', href: '/marketplace/deliverables', available: false, visible: perms.has('creators:read') },
      ],
    },
    {
      group: 'Finance',
      items: [
        { label: 'Payments', href: '/finance/payments', available: true, visible: perms.has('finance:read') },
        { label: 'Reconciliation', href: '/finance/reconciliation', available: true, visible: perms.has('finance:read') },
        { label: 'Ledger', href: '/finance/ledger', available: true, visible: perms.has('finance:read') },
        { label: 'Receipts & Tax', href: '/finance/receipts', available: true, visible: perms.has('finance:read') },
        { label: 'Refund & Payout Approvals', href: '/finance/approvals', available: true, visible: perms.has('finance:read') },
      ],
    },
    {
      group: 'Trust & Support',
      items: [
        { label: 'Disputes', href: '/trust/disputes', available: true, visible: perms.has('disputes:read') },
        { label: 'Support Tickets', href: '/support/tickets', available: true, visible: perms.has('support:read') },
        { label: 'Risk Flags', href: '/trust/risk', available: false, visible: perms.has('disputes:read') },
        { label: 'Content Moderation', href: '/trust/moderation', available: false, visible: perms.has('creators:write') },
      ],
    },
    {
      group: 'Administration',
      items: [
        { label: 'Portal Staff', href: '/staff', available: true, visible: perms.has('staff:read') },
        { label: 'Roles & Permissions', href: '/staff?tab=roles', available: true, visible: perms.has('staff:read') },
        { label: 'Access Reviews', href: '/staff?tab=reviews', available: true, visible: perms.has('staff:read') },
        { label: 'Audit Log', href: '/audit', available: true, visible: perms.has('audit:read') },
        { label: 'Platform Configuration', href: '/config', available: false, visible: perms.has('staff:manage') },
      ],
    },
    {
      group: 'System',
      items: [
        { label: 'Security Center', href: '/security', available: true, visible: perms.has('security:read') },
        { label: 'Integrations', href: '/system/integrations', available: false, visible: perms.has('staff:manage') },
        { label: 'System Health', href: '/system/health', available: true, visible: perms.has('dashboard:read') },
      ],
    },
  ]
    .map((g) => ({ ...g, items: g.items.filter((i) => i.visible) }))
    .filter((g) => g.items.length > 0);
}
