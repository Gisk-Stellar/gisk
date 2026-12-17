export const ATTRIBUTES = {
  person: ['given_name', 'family_name', 'full_name', 'date_of_birth', 'nationality', 'residence_country', 'document_type', 'document_country'],
  company: ['company_name', 'registration_number', 'incorporation_country'],
} as const;

export type SubjectKind = keyof typeof ATTRIBUTES;
export type AttributeName = (typeof ATTRIBUTES)[SubjectKind][number];


export function kindOf(name: AttributeName): SubjectKind {
  return (ATTRIBUTES.person as readonly string[]).includes(name) ? 'person' : 'company';
}
