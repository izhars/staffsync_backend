// constants/onboardingTemplate.js

// Each task: { key, title, description, category, dueInDays, assignTo }
// assignTo: 'employee' | 'hr' | 'manager'
const ONBOARDING_TASKS = [
  {
    key: 'offer-letter-signed',
    title: 'Collect signed offer letter',
    description: 'Upload the signed offer letter to onboarding documents.',
    category: 'onboarding',
    dueInDays: 1,
    assignTo: 'hr',
  },
  {
    key: 'id-proofs',
    title: 'Collect ID & address proofs',
    description: 'Aadhar (front & back), PAN, address proof — upload under onboarding documents.',
    category: 'compliance',
    dueInDays: 2,
    assignTo: 'hr',
  },
  {
    key: 'bank-pf-setup',
    title: 'Bank account & PF/UAN setup',
    description: 'Capture bank details, PF number and UAN on the employee profile.',
    category: 'compliance',
    dueInDays: 3,
    assignTo: 'hr',
  },
  {
    key: 'assign-dept-shift',
    title: 'Assign department, shift & reporting manager',
    description: 'Set department, shift and reportingManager on the user record.',
    category: 'onboarding',
    dueInDays: 2,
    assignTo: 'hr',
  },
  {
    key: 'provision-access',
    title: 'Issue laptop & access credentials',
    description: 'Laptop, email, VPN and app access provisioning.',
    category: 'onboarding',
    dueInDays: 3,
    assignTo: 'hr',
  },
  {
    key: 'orientation',
    title: 'Welcome / orientation session',
    description: 'Schedule orientation and introduce the team.',
    category: 'onboarding',
    dueInDays: 5,
    assignTo: 'manager',
  },
  {
    key: 'training-plan',
    title: 'Training plan for first 30 days',
    description: 'Share a 30-60-90 day plan with the new hire.',
    category: 'training',
    dueInDays: 7,
    assignTo: 'manager',
  },
  {
    key: 'profile-complete',
    title: 'Complete employee profile',
    description: 'Emergency contact, blood group, spouse details (if married).',
    category: 'onboarding',
    dueInDays: 5,
    assignTo: 'employee',
  },
];

const ONBOARDING_DOCUMENTS = [
  { key: 'doc-offer-letter', label: 'Signed offer letter', required: true },
  { key: 'doc-aadhar-front', label: 'Aadhar card (front)', required: true },
  { key: 'doc-aadhar-back', label: 'Aadhar card (back)', required: true },
  { key: 'doc-pan', label: 'PAN card', required: true },
  { key: 'doc-photo-id', label: 'Passport-size photo ID', required: true },
  { key: 'doc-bank-proof', label: 'Bank proof (cancelled cheque/passbook)', required: true },
  { key: 'doc-education', label: 'Highest education certificate', required: false },
  { key: 'doc-experience', label: 'Experience / relieving letters', required: false },
];

const DOC_TYPE_TO_CHECKLIST_KEY = {
  'offer-letter': 'doc-offer-letter',
  'aadhar': 'doc-aadhar-front',
  'aadhar-front': 'doc-aadhar-front',
  'aadhar-back': 'doc-aadhar-back',
  pan: 'doc-pan',
  'photo-id': 'doc-photo-id',
  'bank-proof': 'doc-bank-proof',
  education: 'doc-education',
  experience: 'doc-experience',
  passport: 'doc-photo-id',
  resume: 'doc-experience',
};

module.exports = {
  ONBOARDING_TASKS,
  ONBOARDING_DOCUMENTS,
  DOC_TYPE_TO_CHECKLIST_KEY,
};