/** The SRN type of a check on the whole project group, `srn:project_group/<project_group_id>`. */
export const WHOLE_PROJECT_GROUP = '*';

/**
 * Every built-in action checked on a project group's SRN, with the project group resource
 * types it is checked on. Read through `findProjectGroupActionResourceTypes`
 * (`iamRegistrations.ts`), which adds the ones a deployment registers.
 */
export const PROJECT_GROUP_ACTION_RESOURCE_TYPES: Readonly<
  Record<string, readonly string[]>
> = {
  'project-groups:GetProjectGroup': [WHOLE_PROJECT_GROUP],
  'project-groups:UpdateProjectGroup': [WHOLE_PROJECT_GROUP],
  'project-groups:CreateProject': ['project'],
  'project-groups:ArchiveProject': ['project'],
  'project-groups:CreateApiKey': ['api_key'],
  'project-groups:RotateApiKey': ['api_key'],
  'project-groups:RevokeApiKey': ['api_key'],
  'project-groups:ListMembers': ['member'],
  'project-groups:AddMember': ['member'],
  'project-groups:UpdateMember': ['member'],
  'project-groups:RemoveMember': ['member'],
  'project-groups:GetUsage': ['usage'],
  'project-groups:GetBalance': ['balance'],
  'project-groups:ListStatements': ['statement'],
  'project-groups:ListPolicies': ['policy'],
  'project-groups:CreatePolicy': ['policy'],
  'project-groups:GetPolicy': ['policy'],
  'project-groups:UpdatePolicy': ['policy'],
  'project-groups:DeletePolicy': ['policy'],
};
