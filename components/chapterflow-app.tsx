"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { contributorLink } from "@/lib/contributor-links";
import { callIsOpen, publicProjectGroups, type PublicProject } from "@/lib/public-projects";
import { magazineCallSummary, magazineContributorGuidance } from "@/lib/magazine-copy";
import { needsReviewReminder } from "@/lib/reviewer-reminders";
import { hasSubmittedSecondDraft } from "@/lib/second-draft-recipients";
import { acceptAuthorAgreement, adminUploadDraftManuscript, generatePeerReviewAssignments, resetPeerReviewProcess, reviewProposal, saveCallSettings, savePeerReviewSettings, saveProjectAgreement, sendBulkAuthorEmail, sendPeerReviewFeedbackPacket, sendPeerReviewReminders, submitPeerReview, submitProposal, uploadAnonymisedReviewCopy, uploadDraftManuscript } from "@/app/actions";
import { AuthButtons } from "@/components/auth-buttons";
import { workflowStages } from "@/lib/sample-data";
import { canEditProposal, draftWorkflow } from "@/lib/draft-workflow";
import { selectEditorialDraft } from "@/app/actions";
import { ChapterTracker, FinalAuthorMaterials } from "@/components/chapter-tracker";
import type { ProductionRecord } from "@/lib/chapter-progress";
import { AnonymisationEditor } from "@/components/anonymisation-editor";
import { previewReviewBatch } from "@/lib/review-batch";
import { reviewReadiness } from "@/lib/review-readiness";
import { ReviewDocumentReader } from "@/components/review-document-reader";
import { ManualReviewerAssigner } from "@/components/manual-reviewer";
import { draftUploadError } from "@/lib/upload-error";
import { prepareDirectDraft, finishDirectDraft } from "@/app/direct-draft-actions";
import { createClient as createBrowserSupabaseClient } from "@/lib/supabase/browser";
import { manuscriptMetadata } from "@/lib/manuscript-metadata";
import { createPeerReviewBatch, sendPeerReviewBatchEmails } from "@/app/actions";
import { manageProjectMember, createMagazineIssue } from "@/app/actions";

type ProjectMember = { book_id: string; user_id: string; role: string; profiles: { full_name: string; email: string } | { full_name: string; email: string }[] | null };
type MagazineIssue = { id: string; book_id: string; title: string; submission_deadline: string | null };

type BookRecord = {
  project_type?: string;
  id: string;
  title: string;
  subtitle: string | null;
  description: string | null;
  call_summary: string | null;
  author_guidelines: string | null;
  chapter_spaces: string | null;
  publication_target: string | null;
  public_status: string | null;
  proposal_deadline: string | null;
  decision_date: string | null;
  first_draft_deadline: string | null;
  second_draft_deadline: string | null;
  final_materials_deadline: string | null;
};

type SubmissionRecord = {
  id: string;
  stage: string;
  title: string | null;
  abstract: string | null;
  proposal_outline: string | null;
  author_biography: string | null;
  response_to_feedback: string | null;
  created_at: string;
  submission_files?: SubmissionFileRecord[];
};

type SubmissionFileRecord = {
  id: string;
  storage_path: string;
  file_name: string;
  content_type: string | null;
  byte_size: number | null;
  created_at: string;
};

type PeerReviewFileRecord = {
  id: string;
  book_id: string;
  chapter_id: string;
  storage_path: string;
  file_name: string;
  content_type: string | null;
  byte_size: number | null;
  status: string;
  notes: string | null;
  created_at: string;
};

type ReviewRecord = {
  id: string;
  decision: string;
  feedback: string | null;
  created_at: string;
};

type ChapterRecord = {
  chapter_production?: ProductionRecord | ProductionRecord[] | null;
  email_logs?: { status:string;sent_at:string|null;subject:string;email_kind?:string|null }[];
  editorial_submission_id?: string | null;
  peer_review_feedback_packets?: { id: string; status: string; sent_at: string | null; body: string; included_review_ids?: string[] }[];
  author_id?: string;
  issue_id?: string | null;
  id: string;
  book_id: string;
  title: string;
  abstract: string | null;
  proposal_outline: string | null;
  stage: string;
  status: string;
  current_deadline: string | null;
  created_at: string;
  profiles?: { full_name: string | null; email: string | null } | null;
  submissions?: SubmissionRecord[];
  peer_review_files?: PeerReviewFileRecord[];
  reviews?: ReviewRecord[];
};

type PeerReviewSettingsRecord = {
  id: string;
  book_id: string;
  is_open: boolean;
  required_review_count: number | null;
  review_deadline: string | null;
  instructions: string | null;
};

type PeerReviewRecord = {
  id: string;
  assignment_id: string;
  structure_items: string[] | null;
  structure_rating: string | null;
  structure_feedback: string | null;
  mission_alignment_rating: string | null;
  mission_alignment_feedback: string | null;
  flow_rating: string | null;
  flow_feedback: string | null;
  story_rating: string | null;
  story_feedback: string | null;
  writing_rating: string | null;
  writing_feedback: string | null;
  anonymity_rating: string | null;
  anonymity_feedback: string | null;
  recommendations: string | null;
  overall_recommendation: string | null;
  created_at: string;
};

type PeerReviewAssignmentRecord = {
  review_deadline?:string|null;
  is_manual?:boolean;
  peer_review_drafts?: {fields:Partial<PeerReviewRecord>;updated_at:string}[];
  batch_id?: string | null;
  batch?: { id: string; name: string; review_deadline: string | null } | Array<{ id: string; name: string; review_deadline: string | null }> | null;
  id: string;
  book_id: string;
  chapter_id: string;
  reviewer_id: string;
  status: string;
  notified_at: string | null;
  reminder_sent_at: string | null;
  created_at: string;
  reviewer?: { full_name: string | null; email: string | null } | Array<{ full_name: string | null; email: string | null }> | null;
  chapter?: ChapterRecord | ChapterRecord[] | null;
  peer_reviews?: PeerReviewRecord[];
};

type BookAgreementRecord = {
  id: string;
  book_id: string;
  version: number;
  title: string;
  publisher: string;
  strategic_partner: string;
  lead_editor: string;
  is_active: boolean;
  created_at: string;
};

type AgreementAcceptanceRecord = {
  id: string;
  agreement_id: string;
  book_id: string;
  chapter_id: string;
  author_id: string;
  signature_name: string;
  author_email: string;
  institution: string | null;
  lyis_membership: string | null;
  confirmations: string[] | null;
  accepted_at: string;
  profiles?: { full_name: string | null; email: string | null } | Array<{ full_name: string | null; email: string | null }> | null;
  chapters?: { title: string | null } | Array<{ title: string | null }> | null;
};

type ChapterFlowAppProps = {
  authorMessages: AuthorMessage[];
  authorMessagesError?: boolean;
  publicProjects: PublicProject[];
  initialProjectId?: string;
  initialView?: string;
  chapterLoadError?: string;
  reviewBatches: ReviewBatch[];
  peerReviewSettingsError?: string;
  isSuperAdmin: boolean;
  userId?: string;
  projectMembers: ProjectMember[];
  magazineIssues: MagazineIssue[];
  userEmail?: string | null;
  userName?: string | null;
  userRole?: "admin" | "facilitator" | "author" | null;
  books: BookRecord[];
  chapters: ChapterRecord[];
  peerReviewSettings: PeerReviewSettingsRecord[];
  peerReviewAssignments: PeerReviewAssignmentRecord[];
  bookAgreements: BookAgreementRecord[];
  agreementAcceptances: AgreementAcceptanceRecord[];
};

type ReviewBatch = { id: string; book_id: string; name: string; review_deadline: string | null; required_review_count: number };
type AuthorMessage = { id: string; chapter_id: string; subject: string; body: string; sent_at: string | null };

const reviewEmailTemplates = [
  {
    id: "proposal-approved-first-draft",
    label: "Proposal approved - first draft guidance",
    subject: "Your chapter proposal has been approved",
    body:
      "Thank you for your proposal. We are pleased to invite you to prepare your first draft for the edited collection.\n\nFirst draft guidance:\n- Submit your chapter as a Microsoft Word document (.docx).\n- Aim for 5,000 to 7,000 words, excluding references.\n- Use clear, accessible, story-led writing rooted in your lived leadership experience.\n- Connect your experience lightly to relevant leadership ideas, professional reading, or research where helpful.\n\nFormatting guidance:\n- Font: Times New Roman, 12 point.\n- Line spacing: 1.5.\n- Margins: standard/normal margins.\n- Referencing: APA 7th Edition for any sources cited.\n\nSuggested heading structure:\n1. Chapter title\n2. Author name, role, institution, and contact details\n3. Short chapter overview\n4. Introduction to the leadership story or experience\n5. School context and rationale\n6. What happened: decisions, tensions, and learning\n7. Practical implications for international school leaders\n8. Reflection and concluding recommendations\n9. References"
  },
  {
    id: "proposal-improvements",
    label: "Proposal needs improvements",
    subject: "Feedback on your chapter proposal",
    body:
      "Thank you for submitting your chapter proposal. We can see the potential in the idea, but we would like you to revise and strengthen the proposal before a final decision is made.\n\nPlease use the feedback below to clarify the focus of the chapter, the leadership story or experience you plan to draw on, and what other international school leaders might learn from it."
  },
  {
    id: "proposal-not-selected",
    label: "Proposal not selected",
    subject: "Update on your chapter proposal",
    body:
      "Thank you for taking the time to submit a chapter proposal. After review, we are not able to take this proposal forward for the current edited collection.\n\nWe appreciate the care and thought that went into your submission."
  },
  {
    id: "general-editorial-feedback",
    label: "General editorial feedback",
    subject: "Editorial feedback on your ChapterFlow submission",
    body:
      "Thank you for your submission. Please review the editorial feedback below and use it to guide your next revision or next stage of work."
  },
  {
    id: "september-writer-momentum",
    label: "September 1 - two-month writing reminder",
    subject: "Two-month writing reminder for your chapter",
    body:
      "I hope your chapter is beginning to take shape and that you are finding space to develop the story, reflection, and practical learning you want to share.\n\nSeptember 1 marks roughly the two-month point in our writing window, so this is a gentle reminder to keep the chapter moving. At this stage, you may not have a finished draft, but it would be helpful to have a clear direction, a working structure, and some early writing underway.\n\nPlease also look out for a forthcoming invitation to a short author meeting/webinar on getting your chapter ready. The session will offer guidance on structure, tone, expectations, and the next steps in the editorial process.\n\nIf you are unsure about the direction of your chapter, have hit a difficulty, or think you may need support with the timeline, please do get in touch early. We want this to be a thoughtful and supportive process, and it is much easier to help when we know what is happening.\n\nThank you again for being part of this project. Your contribution matters, and I am looking forward to seeing these chapters develop into a strong collection of real leadership stories from the field."
  },
  {
    id: "october-author-meeting",
    label: "October 11 Mission Integrity author meeting invitation",
    subject: "Invitation: Author meeting for Mission Integrity on October 11",
    body:
      "Thank you for submitting your chapter proposal, \"{{chapter_title}}\". We are grateful for the thought you have already put into the project and encourage you to continue developing your ideas and writing process.\n\nWe would like to invite you to the author meeting for Mission Integrity on October 11 at 8:00 a.m. UK time. The meeting will last approximately 45 minutes.\n\nGoogle Meet joining information:\nhttps://meet.google.com/ave-show-szf\n\nWe will use this meeting to:\n- See where authors are in the writing process.\n- Finalise expectations for the draft chapter.\n- Support authors who are still shaping or developing their ideas.\n- Give a brief overview of the next stage of the process.\n- Introduce you to the editorial team.\n\nThe purpose of the meeting is to bring our authors together, help everyone stay on track, and make sure we are aligned as the chapters move forward.\n\nIf you have any issues, questions, or concerns before then, you are very welcome to email the editorial team."
  },
  {
    id: "october-author-meeting-reminder",
    label: "October 11 Mission Integrity author meeting reminder",
    subject: "Reminder: Author meeting for Mission Integrity on October 11",
    body:
      "This is a reminder that the author meeting for Mission Integrity will take place on October 11 at 8:00 a.m. UK time.\n\nGoogle Meet joining information:\nhttps://meet.google.com/ave-show-szf\n\nThe meeting will last approximately 45 minutes. We will use the time to:\n- Bring authors together as we move into the next stage of the writing process.\n- Check where everyone is with their chapter development.\n- Clarify expectations for the draft chapter.\n- Discuss the structure and tone of the chapters.\n- Offer support for authors who are still shaping their ideas.\n- Explain the next steps in the editorial and review process.\n- Introduce or reconnect with the editorial team.\n\nThe purpose of the meeting is to help everyone stay on track, make sure we are aligned, and answer any questions authors may have at this stage.\n\nPlease do your best to attend. If you have any questions before the meeting, feel free to get in touch."
  },
  {
    id: "first-draft-november-15",
    label: "First draft reminder - November 15 deadline",
    subject: "Your chapter still matters: please submit a draft by 15 November",
    body: "Thank you for your proposal, \"{{chapter_title}}\", and for the experience and perspective you are bringing to {{book_title}}. If you have not yet turned your proposal into a chapter draft, please be assured that getting a draft submitted is still the right next step.\n\nWe are extending the first draft deadline to 15 November 2026. There is still an opportunity to move your chapter forward, and we would very much like to read what you have developed so far.\n\nYour draft does not need to be polished or fully complete. Please submit your current version, even if some sections need developing, references need checking, or your conclusion is still taking shape. You can briefly note any unfinished areas when you upload it. A working draft gives the editorial team something to respond to and helps us guide you through the next stage.\n\nStart with the leadership experience you want to share: the context, what happened, the decisions or tensions you encountered, and what you learned. Then draw out what other international school leaders might take from your story. Clear, honest writing in your own voice is a valuable starting point.\n\nPlease sign in to ChapterFlow and upload your chapter as a Word document (.docx) through Draft upload by 15 November. If you are having difficulty uploading or need support to move forward, please contact the editorial team.\n\nThank you for staying with the project. Your contribution matters, and we look forward to helping you develop it further."
  },
  {
    id: "first-draft-extension",
    label: "First draft overdue - one-week extension",
    subject: "One more week: please share your draft for {{book_title}}",
    body: "The original first draft deadline has now passed, and we are extending the submission window by one week, until 8 November 2026, for your chapter, \"{{chapter_title}}\".\n\nPlease use this extra week to get your current draft uploaded to ChapterFlow. It does not need to be polished or complete. If some sections still need development, references need checking, or your conclusion is taking shape, please submit what you have and briefly note any unfinished areas.\n\nA working draft gives us something to respond to and helps us move your chapter into the next stage of editorial development. Revision is part of the process: we can support a draft that is on the page, and your experience and voice are worth sharing. Please do not hold back your contribution while waiting for it to feel perfect.\n\nUpload your draft as a Word document (.docx) through your author dashboard by 8 November. Keep the focus on your leadership story, what happened, what you learned, and what other leaders can take from it. Use clear headings and include references where available; flag any gaps in the upload notes.\n\nThank you for staying with the project and for making time to bring your chapter forward. We look forward to reading your work in progress. No reply is needed; please upload your draft through ChapterFlow."
  },
  {
    id: "one-week-first-draft-reminder",
    label: "One week to go - first draft not submitted",
    subject: "One week to go: your chapter for {{book_title}}",
    body: "There is just one week to go until the first draft deadline for your chapter, \"{{chapter_title}}\", for {{book_title}}. Please upload your manuscript through your ChapterFlow author dashboard by {{next_deadline}}.\n\nSubmission checklist:\n- Upload a Microsoft Word document (.docx).\n- Aim for 5,000 to 7,000 words, excluding references.\n- Use Times New Roman, 12 point, 1.5 line spacing and standard margins.\n- Include a chapter overview, introduction to your leadership story, school context and rationale, what happened and what you learned, practical implications, concluding reflections and references.\n- Keep the writing clear, accessible and grounded in your lived leadership experience, drawing lightly on relevant research or leadership ideas.\n- Use APA 7th Edition for references.\n- Check personal and contextual anonymity, including details that could identify people or schools.\n- Include your author biography of 100 to 150 words and check your affiliation and contact details.\n\nThank you for the time and care you are putting into your chapter. We look forward to reading your draft. No reply is needed; please submit your manuscript through ChapterFlow."
  },
  {
    id: "first-draft-received",
    label: "First draft received - next steps after October 30",
    subject: "Thank you for submitting your first draft",
    body:
      "Thank you for submitting the first draft of your chapter, \"{{chapter_title}}\".\n\nWe appreciate the time, thought, and care that has gone into developing your chapter so far. Reaching the first draft stage is an important milestone in the process, and we are grateful for your continued commitment to the project.\n\nAt this stage, please continue to keep your own copy of the draft and any notes you may want to return to later. After October 30, we will begin the next stage of the editorial process and will share more detailed information about what happens next, including review, feedback, and any revisions that may be needed.\n\nFor now, thank you again for getting your draft submitted. If you have any immediate questions or concerns, please feel free to contact the editorial team."
  },
  {
    id: "author-publication-licence-agreement",
    label: "Author agreement signing request",
    subject: "Please review and sign the Mission Integrity author agreement",
    body:
      "Dear {{author_name}},\n\nThank you again for your contribution to Mission Integrity and for the work you are doing on \"{{chapter_title}}\".\n\nAs we move from first drafts into the next editorial stage, please sign in to ChapterFlow and open the Author agreement section in your author dashboard. The agreement page sets out the contribution and publication licence for the project, including copyright, publication rights, author responsibilities, editorial review, promotion, and the 12-month republication restriction.\n\nYou will be asked to read the agreement, confirm the key points, type your signature, and submit it electronically. Once submitted, ChapterFlow will save the signed record against your chapter, so no separate paper form is needed.\n\nIf you have any questions about the agreement, please contact the editorial team before signing."
  },
  {
    id: "peer-review-test-email-correction",
    label: "Correction - peer review email sent in error",
    subject: "Please disregard recent peer review assignment email",
    body:
      "You may have received a recent email from ChapterFlow about peer review assignments.\n\nPlease disregard that message for now. It was sent in error while we were testing and configuring the peer review workflow within the system.\n\nNo action is required from you at this stage. We will contact you again when the peer review process is formally ready to begin, with clear instructions and confirmed timelines.\n\nThank you for your understanding, and apologies for any confusion caused."
  }
];

const chapterStructureItems = [
  "Chapter title is clear and appropriate",
  "Short chapter overview is present",
  "Introduction to the leadership story or experience is included",
  "School context and rationale are explained",
  "Key event, decision, challenge, or experience is described",
  "The chapter explains what happened and why it mattered",
  "Practical implications for school leaders are included",
  "Reflection or lessons learned are included",
  "Concluding recommendations are included",
  "References or evidence are used where appropriate"
];

const agreementSections = [
  {
    title: "Contribution and Editorial Process",
    body: "You have submitted a proposal and/or draft chapter for consideration for Mission Integrity. Participation includes editorial development, possible peer review, feedback, revision and final approval. Acceptance of a proposal or participation in review does not guarantee final publication."
  },
  {
    title: "Copyright and Licence to Publish",
    body: "You retain copyright in your original contribution. Upon final acceptance, you grant the publisher a worldwide licence to edit, reproduce, publish, distribute, sell and promote your chapter as part of the book in print, electronic and appropriate related formats."
  },
  {
    title: "Author Use and Republication",
    body: "You may continue to use the ideas from your chapter in teaching, research, presentations and professional activity. To protect the first publication, you agree not to publish the complete chapter, or a substantially identical version, elsewhere for 12 months after publication without prior written agreement."
  },
  {
    title: "Author Responsibilities",
    body: "You confirm that the contribution is substantially your own original work, that co-authors have agreed where applicable, that citations and permissions are complete, and that the chapter does not knowingly contain defamatory, unlawful or materially misleading material."
  },
  {
    title: "Artificial Intelligence",
    body: "You remain responsible for originality, accuracy, attribution and integrity. Any substantive use of generative artificial intelligence in developing the chapter should be disclosed to the lead editor. AI systems cannot be listed as authors or co-authors."
  },
  {
    title: "Review, Withdrawal and Publication Integrity",
    body: "The publisher and lead editor may make reasonable changes for grammar, formatting, referencing, consistency and house style. Material changes will normally be referred back to you. Withdrawal after final acceptance and production will require agreement except for compelling legal, ethical or research-integrity reasons."
  },
  {
    title: "Promotion, Conference Activity and Financial Arrangements",
    body: "The publisher and strategic partner may use your name, approved biography, affiliation, chapter title, abstract, photograph where provided, and reasonable extracts to promote the book. Authors will not ordinarily receive royalties from the edited volume. Additional activities such as webinars, panels or conference events are encouraged but voluntary."
  }
];

const agreementConfirmations = [
  "I have read and understood the Author Contribution and Publication Licence Agreement.",
  "I confirm that my contribution is substantially my own original work.",
  "I understand that final publication is subject to editorial review, revision and final acceptance.",
  "I grant the publisher the licence needed to publish, distribute and promote my chapter as part of Mission Integrity.",
  "I understand the 12-month restriction on publishing the complete chapter, or a substantially identical version, elsewhere without prior written agreement.",
  "I understand that any substantive use of generative AI should be disclosed to the lead editor."
];

const fallbackBook: BookRecord = {
  id: "",
  title: "ChapterFlow",
  subtitle: "Call for chapter proposals",
  description: "Welcome to ChapterFlow. Sign in to create your author profile and submit your chapter proposal.",
  call_summary: "The editor has not published a call yet. Once the call is open, the story proposal form and deadlines will appear here.",
  author_guidelines: "Create an account, read the call carefully, then submit your proposed chapter title and story summary for review.",
  chapter_spaces: "",
  publication_target: "",
  public_status: "draft",
  proposal_deadline: null,
  decision_date: null,
  first_draft_deadline: null,
  second_draft_deadline: null,
  final_materials_deadline: null
};

function formatDate(date?: string | null) {
  if (!date) return "To be confirmed";
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(date));
}

function displayStatus(status: string) {
  return status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function statusClass(status: string) {
  return `pill ${status.replaceAll("_", "-")}`;
}

function singleRecord<T>(value?: T | T[] | null) {
  return Array.isArray(value) ? value[0] : value;
}

function latestDraftSubmission(chapter?: ChapterRecord | null, stage?: string) {
  return [...(chapter?.submissions ?? [])]
    .filter((submission) => stage ? submission.stage === stage : submission.stage.includes("draft"))
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
}

function fileHref(file: SubmissionFileRecord) {
  if (file.storage_path.startsWith("http://") || file.storage_path.startsWith("https://")) return file.storage_path;
  return `/api/submission-files/${file.id}`;
}

function peerReviewFileHref(file: PeerReviewFileRecord) {
  if (file.storage_path.startsWith("http://") || file.storage_path.startsWith("https://")) return file.storage_path;
  return `/api/peer-review-files/${file.id}`;
}

function latestApprovedReviewCopy(chapter?: ChapterRecord | null) {
  return [...(chapter?.peer_review_files ?? [])]
    .filter((file) => file.status === "approved")
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
}

function displayChoice(value?: string | null) {
  return value ? displayStatus(value) : "Not supplied";
}

function formatPeerReviewForAuthor(review: PeerReviewRecord) {
  return [
    `Required structure check: ${review.structure_items?.join(", ") || "No structure items selected."}`,
    `Structure rating: ${displayChoice(review.structure_rating)}`,
    `Structure feedback: ${review.structure_feedback || "No feedback supplied."}`,
    "",
    `Mission Integrity alignment: ${displayChoice(review.mission_alignment_rating)}`,
    review.mission_alignment_feedback || "No feedback supplied.",
    "",
    `Flow and reader journey: ${displayChoice(review.flow_rating)}`,
    review.flow_feedback || "No feedback supplied.",
    "",
    `Story, voice, and field experience: ${displayChoice(review.story_rating)}`,
    review.story_feedback || "No feedback supplied.",
    "",
    `Writing standard and accessibility: ${displayChoice(review.writing_rating)}`,
    review.writing_feedback || "No feedback supplied.",
    "",
    `Anonymity and contextual confidentiality: ${displayChoice(review.anonymity_rating)}`,
    review.anonymity_feedback || "No feedback supplied.",
    "",
    `Top three actions:`,
    review.recommendations || "No actions supplied.",
    "",
    `Overall recommendation: ${displayChoice(review.overall_recommendation)}`
  ].join("\n");
}

export function ChapterFlowApp({ authorMessages, authorMessagesError, publicProjects, initialProjectId, initialView, userEmail, userName, userRole, books, chapters, peerReviewSettings, peerReviewAssignments, bookAgreements, agreementAcceptances, isSuperAdmin, userId, projectMembers, magazineIssues, peerReviewSettingsError, reviewBatches, chapterLoadError }: ChapterFlowAppProps) {
  const isSignedIn = Boolean(userEmail);
  let canViewAdmin = userRole === "admin";
  let canViewFacilitator = userRole === "facilitator" || canViewAdmin;
  const defaultView = !isSignedIn ? "public" : canViewAdmin ? "admin" : canViewFacilitator ? "facilitator" : "author";
  const [role, setRole] = useState<"public" | "admin" | "facilitator" | "author">(initialView === 'public' ? 'public' : initialView === 'author' && isSignedIn ? 'author' : defaultView);
  const openBooks = books.filter((book) => book.public_status === "open");
  const authorProjectIds = new Set(
    userEmail ? chapters.filter((chapter) => chapter.profiles?.email?.toLowerCase() === userEmail.toLowerCase()).map((chapter) => chapter.book_id) : []
  );
  const reviewerProjectIds=new Set(peerReviewAssignments.filter(assignment=>assignment.reviewer_id===userId).map(assignment=>assignment.book_id));
  const projectOptions = isSignedIn
    ? books.filter((book) => canViewAdmin || canViewFacilitator || book.public_status === "open" || authorProjectIds.has(book.id) || reviewerProjectIds.has(book.id))
    : openBooks;
  const visibleBooks = projectOptions.length ? projectOptions : books;
  const [selectedBookId, setSelectedBookId] = useState(visibleBooks.find((book) => book.id === initialProjectId)?.id ?? visibleBooks[0]?.id ?? "");
  const selectedBook = visibleBooks.find((book) => book.id === selectedBookId) ?? visibleBooks[0] ?? fallbackBook;
  const publicProject = publicProjects.find((project) => project.id === initialProjectId);
  const publicBook = publicProject && !books.some((book) => book.id === publicProject.id)
    ? { ...fallbackBook, ...publicProject, project_type: publicProject.project_type ?? 'book' }
    : selectedBook;
  const showProjectDirectory = role === 'public' && !initialProjectId;
  const [selectedIssueId, setSelectedIssueId] = useState("");
  const projectIssues = magazineIssues.filter((issue) => issue.book_id === selectedBook.id);
  const selectedIssue = projectIssues.find((issue) => issue.id === selectedIssueId) ?? projectIssues[0];
  const projectRole = projectMembers.find((member) => member.book_id === selectedBook.id && member.user_id === userId)?.role;
  canViewAdmin = isSuperAdmin || projectRole === "admin";
  canViewFacilitator = canViewAdmin || projectRole === "facilitator";
  const bookChapters = selectedBook.id ? chapters.filter((chapter) => chapter.book_id === selectedBook.id) : chapters;
  const selectedPeerReviewSettings = peerReviewSettings.find((settings) => settings.book_id === selectedBook.id);
  const selectedPeerReviewAssignments = selectedBook.id
    ? peerReviewAssignments.filter((assignment) => assignment.book_id === selectedBook.id)
    : peerReviewAssignments;
  const selectedAgreement = bookAgreements.find((agreement) => agreement.book_id === selectedBook.id && agreement.is_active) ?? bookAgreements.find((agreement) => agreement.book_id === selectedBook.id);
  const selectedAgreementAcceptances = selectedBook.id
    ? agreementAcceptances.filter((acceptance) => acceptance.book_id === selectedBook.id)
    : agreementAcceptances;
  const authorChapter = userEmail
    ? bookChapters.find((chapter) => chapter.profiles?.email?.toLowerCase() === userEmail.toLowerCase() && (selectedBook.project_type !== "magazine" || chapter.issue_id === selectedIssue?.id))
    : undefined;
  const authorAgreementAcceptance = authorChapter
    ? selectedAgreementAcceptances.find((acceptance) => acceptance.chapter_id === authorChapter.id)
    : undefined;

  const stats = useMemo(
    () => [
      { label: "Proposals", value: bookChapters.filter((chapter) => chapter.stage.includes("proposal")).length },
      { label: "Awaiting review", value: bookChapters.filter((chapter) => chapter.status === "pending_review").length },
      { label: "Approved", value: bookChapters.filter((chapter) => chapter.status === "approved").length },
      { label: "Revisions", value: bookChapters.filter((chapter) => chapter.status === "revision_requested").length }
    ],
    [bookChapters]
  );

  return (
    <main className={isSignedIn && role !== 'public' ? 'workspace-shell' : undefined}>
      <header className="topbar">
        <div>
          <p className="eyebrow">Books and magazines</p>
          <h1><a href="/" className="home-brand">ChapterFlow</a></h1>
        </div>
        <div className="top-actions">
          <div className="role-switch" aria-label="Choose view">
            <button className={role === "public" ? "active" : ""} onClick={() => setRole("public")}>Public</button>
            {isSignedIn ? <button className={role === "author" ? "active" : ""} onClick={() => setRole("author")}>Author</button> : null}
            {canViewFacilitator ? <button className={role === "facilitator" ? "active" : ""} onClick={() => setRole("facilitator")}>Facilitator</button> : null}
            {canViewAdmin ? <button className={role === "admin" ? "active" : ""} onClick={() => setRole("admin")}>Admin</button> : null}
          </div>
          {!showProjectDirectory ? <label className="project-switcher">Project<select value={selectedBook.id} onChange={(event) => setSelectedBookId(event.target.value)}>{visibleBooks.map((book) => <option key={book.id} value={book.id}>{book.title}</option>)}</select></label> : null}
          {!showProjectDirectory || isSignedIn ? <AuthButtons isSignedIn={isSignedIn} email={userEmail} projectId={selectedBook.id} /> : null}
        </div>
      </header>
      {chapterLoadError ? <section className="panel admin-page" role="alert"><strong>Chapter records could not be loaded.</strong><p>{canViewAdmin ? chapterLoadError : "Please contact the editor. Your submissions have not been deleted."}</p></section> : null}
      {peerReviewSettingsError ? <section className="panel admin-page" role="alert"><strong>Peer review availability could not be loaded.</strong><p>{canViewAdmin ? peerReviewSettingsError : "Please contact the editor. Your assignments have not been reset."}</p></section> : null}
      {role === "author" && selectedBook.project_type === "magazine" ? <label className="panel admin-page">Magazine issue<select value={selectedIssue?.id ?? ""} onChange={(event) => setSelectedIssueId(event.target.value)}>{projectIssues.map((issue) => <option key={issue.id} value={issue.id}>{issue.title}</option>)}</select></label> : null}

      {isSuperAdmin ? <section className="panel admin-page"><p className="eyebrow">Super admin</p><h2>Project team: {selectedBook.title}</h2><form action={manageProjectMember} className="form-grid"><input type="hidden" name="book_id" value={selectedBook.id} /><label>Team member email<input name="email" type="email" required /></label><label>Project access<select name="role"><option value="admin">Project admin / editor</option><option value="facilitator">Facilitator (read only)</option><option value="remove">Remove access</option></select></label><button type="submit">Save project access</button></form>{projectMembers.filter((member) => member.book_id === selectedBook.id).map((member) => <p key={member.user_id}>{singleRecord(member.profiles)?.email} — {member.role}</p>)}</section> : null}
      {canViewAdmin && selectedBook.project_type === "magazine" ? <section className="panel admin-page"><h2>Magazine issues</h2><form action={createMagazineIssue} className="form-grid"><input type="hidden" name="book_id" value={selectedBook.id} /><label>Issue title<input name="title" required /></label><label>Submission deadline<input name="submission_deadline" type="date" /></label><button type="submit">Create issue</button></form>{magazineIssues.filter((issue) => issue.book_id === selectedBook.id).map((issue) => <p key={issue.id}>{issue.title} · {formatDate(issue.submission_deadline)}</p>)}</section> : null}

      {canViewAdmin && selectedBook.project_type === 'magazine' ? <section className="panel admin-page"><h2>Contributor call link</h2>{selectedBook.public_status === 'open' ? <><a href={contributorLink(selectedBook.id)}>Open public call for contributors</a><label>Shareable link<input readOnly value={`https://chapterflow.xyz${contributorLink(selectedBook.id)}`} onFocus={(event) => event.target.select()} /></label></> : <p>Set this project's Public status to Open to list its call on the public page.</p>}{!projectIssues.length ? <p>Create a magazine issue above before inviting article proposals.</p> : null}</section> : null}
      {role === "admin" && canViewAdmin ? (
        <AdminView reviewBatches={reviewBatches.filter((batch) => batch.book_id === selectedBook.id)} key={selectedBook.id} book={selectedBook} books={books} chapters={bookChapters} stats={stats} peerReviewSettings={selectedPeerReviewSettings} peerReviewAssignments={selectedPeerReviewAssignments} agreement={selectedAgreement} agreementAcceptances={selectedAgreementAcceptances} isSuperAdmin={isSuperAdmin} />
      ) : role === "facilitator" && canViewFacilitator ? (
        <FacilitatorView book={selectedBook} chapters={bookChapters} stats={stats} agreementAcceptances={selectedAgreementAcceptances} />
      ) : role === "author" && isSignedIn ? (
        <AuthorView key={`${selectedBook.id}-${selectedIssue?.id ?? ""}`} messages={authorMessages.filter((message) => bookChapters.some((chapter) => chapter.id === message.chapter_id) || selectedPeerReviewAssignments.some((assignment) => assignment.chapter_id === message.chapter_id))} messagesError={authorMessagesError} issues={selectedIssue ? [selectedIssue] : []} book={selectedBook} userName={userName} userEmail={userEmail} chapter={authorChapter} agreement={selectedAgreement} agreementAcceptance={authorAgreementAcceptance} peerReviewSettings={selectedPeerReviewSettings} peerReviewAssignments={selectedPeerReviewAssignments} />
      ) : (
        showProjectDirectory ? <ProjectDirectory projects={publicProjects} /> : <PublicView book={publicBook} isSignedIn={isSignedIn} />
      )}
    </main>
  );
}

function ProjectDirectory({ projects }: { projects: PublicProject[] }) {
  const groups = publicProjectGroups(projects);
  function cards(items: PublicProject[], open: boolean) {
    return <div className="project-directory-grid">{items.map((project) => <article className={`project-call-card ${open ? 'call-open' : 'call-closed'}`} key={project.id}>
      <div className="project-call-meta"><span>{project.project_type === 'magazine' ? 'Magazine · Call for contributors' : 'Edited book · Call for proposals'}</span><span className={open ? 'call-status-open' : 'pill'}>{open ? 'OPEN' : 'Proposals closed'}</span></div>
      <h3>{project.title}</h3>
      {project.call_summary ? <p>{project.call_summary}</p> : open ? <p>{project.project_type === 'magazine' ? magazineCallSummary : 'Have an experience, insight or idea to share? We would love to hear from you.'}</p> : null}
      {project.proposal_deadline ? <p className={open ? 'call-deadline' : 'muted'}><span>{open ? 'Proposals close' : 'Proposal deadline'}</span><strong>{formatDate(project.proposal_deadline)}</strong></p> : null}
      <a className={`button-link ${open ? 'open-call-link' : ''}`} href={contributorLink(project.id)}>{open ? project.project_type === 'magazine' ? 'Contribute to this magazine' : 'View call and submit a proposal' : 'View project'}</a>
    </article>)}</div>;
  }
  return <section className="public-view project-directory"><div className="directory-welcome"><img src="/chapterflow-publishing-studio.png" alt="" fetchPriority="high" /><div className="directory-welcome-copy"><p className="eyebrow">Books. Magazines. Your voice.</p><h2>Welcome to ChapterFlow</h2><p>A place for thoughtful ideas and stories worth sharing. Find your publication and become part of the conversation.</p><a className="button-link" href="#open-calls">Explore open calls</a></div></div>
    <section aria-labelledby="open-calls"><div className="directory-section-heading"><div><p className="eyebrow">Your next contribution starts here</p><h2 id="open-calls">Open for your ideas</h2></div><p>Choose a publication to view the call and submit your proposal.</p></div>{groups.open.length ? cards(groups.open, true) : <p>No calls are currently open.</p>}</section>
    {groups.closed.length ? <section aria-labelledby="closed-calls"><h2 id="closed-calls">Closed calls</h2>{cards(groups.closed, false)}</section> : null}
  </section>;
}

function PublicView({ book, isSignedIn }: { book: BookRecord; isSignedIn: boolean }) {
  return (
    <section className="public-view">
      <div className="intro-band">
        <p className="eyebrow">Welcome to ChapterFlow</p>
        <h2>{book.title}</h2>
        <p>{book.call_summary || (book.project_type === 'magazine' ? magazineCallSummary : book.description || "Create an account to view the call and submit your chapter proposal.")}</p>
      </div>
      {!callIsOpen(book) ? <section className="panel"><span className="pill">Proposals closed</span><h2>This call is now closed</h2><p>We are no longer accepting new proposals. Existing authors can sign in to continue their drafts and reviews.</p><AuthButtons isSignedIn={isSignedIn} projectId={book.id} /></section> : book.project_type !== "magazine" ? <article className="panel second-call-panel">
        <div className="second-call-copy">
          <p className="eyebrow">Third call now open</p>
          <h2>Final opportunity to submit a chapter proposal</h2>
          <p>
            We have been encouraged by the response to this project and are now inviting a third round of chapter proposals.
            This call is for story-led chapters that share real leadership experiences connected to Mission Integrity in
            international schools.
          </p>
          <p>
            If you would like to contribute, please create an account or sign in, then submit your chapter title and short
            proposal by <strong>October 9</strong>.
          </p>
        </div>
        <img
          className="second-call-graphic"
          src="/third-call-for-chapters-october-9.png"
          alt="Third Call for Chapters: Leadership With Mission Integrity. Deadline: October 9."
        />
      </article> : <section className="panel"><h2>Call for contributors</h2><p>{book.author_guidelines || magazineContributorGuidance}</p>{book.public_status === 'open' ? isSignedIn ? <a className="button-link" href={contributorLink(book.id, true)}>Submit an article proposal</a> : <AuthButtons isSignedIn={false} projectId={book.id} /> : <p>Submissions are not currently open.</p>}</section>}
      <article className="panel deadline-card">
        <div className="section-heading">
          <p className="eyebrow">Key dates</p>
          <h2>Submission timeline</h2>
        </div>
        <DeadlineStrip book={book} />
        <AuthPrompt isSignedIn={isSignedIn} />
      </article>
      {book.project_type !== "magazine" ? <AuthorGuidance /> : null}
    </section>
  );
}

function AuthorGuidance() {
  return (
    <section className="panel guidance-panel">
      <div className="section-heading">
        <p className="eyebrow">Author guidance</p>
        <h2>Story-led chapters from the field</h2>
        <p className="muted">We welcome contributions from experienced practitioners, researchers, and educational leaders across the international school sector. Chapters should be rooted in real experience and written for leaders who want to learn from honest, thoughtful stories of practice.</p>
      </div>
      <div className="guidance-grid">
        <GuidanceBlock title="What We Are Looking For">
          <p>Authors should propose a chapter that:</p>
          <ul>
            <li>Tells a real story or describes a lived leadership experience connected to Mission Integrity.</li>
            <li>Shows what happened, why it mattered, and what others can learn from it.</li>
            <li>Connects the experience lightly to relevant leadership ideas, research, or professional reading.</li>
            <li>Offers practical insight for aspiring and experienced international school leaders.</li>
          </ul>
        </GuidanceBlock>
        <GuidanceBlock title="Chapter Length">
          <p>5,000 to 7,000 words, excluding references.</p>
        </GuidanceBlock>
        <GuidanceBlock title="Possible Structure">
          <ul>
            <li>Introduce the leadership story, question, or moment of practice.</li>
            <li>Describe the school context and why mission or vision mattered.</li>
            <li>Explain what happened and the decisions, tensions, or learning involved.</li>
            <li>Draw out practical implications for other school leaders.</li>
            <li>Connect briefly to relevant ideas, frameworks, or research where helpful.</li>
            <li>Close with reflections, lessons learned, or recommendations.</li>
          </ul>
        </GuidanceBlock>
        <GuidanceBlock title="Use of Evidence">
          <ul>
            <li>Use research, frameworks, or professional literature to support the story, not overwhelm it.</li>
            <li>Keep the writing accessible to busy school leaders.</li>
            <li>Use APA 7th Edition for any sources you cite.</li>
            <li>Ensure all references are complete and accurate.</li>
          </ul>
        </GuidanceBlock>
        <GuidanceBlock title="Style Guidelines">
          <ul>
            <li>Write in clear, professional, human language.</li>
            <li>Use your own voice and avoid excessive jargon.</li>
            <li>Use headings and subheadings to improve readability.</li>
            <li>Clearly label tables and figures, with permissions where required.</li>
            <li>Define specialist terminology when first introduced, or choose simpler wording where possible.</li>
          </ul>
        </GuidanceBlock>
        <GuidanceBlock title="Originality">
          <p>By submitting a chapter, authors confirm that the work is original, has not been previously published, is not under consideration elsewhere, and has appropriate permissions for any copyrighted material.</p>
          <p>All submissions may be screened for originality.</p>
        </GuidanceBlock>
        <GuidanceBlock title="Review Process">
          <p>Each chapter will undergo editorial review. Authors may be asked to revise their work so that the chapter remains clear, useful, authentic, and aligned with the overall vision of the book.</p>
        </GuidanceBlock>
        <GuidanceBlock title="Submission Requirements">
          <ul>
            <li>Chapter manuscript in Microsoft Word (.docx)</li>
            <li>Author biography of 100 to 150 words</li>
            <li>Professional photograph, optional</li>
            <li>Institutional affiliation and contact details</li>
          </ul>
        </GuidanceBlock>
      </div>
      <SampleProposal />
    </section>
  );
}

function GuidanceBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <article className="guidance-block">
      <h3>{title}</h3>
      {children}
    </article>
  );
}

function SampleProposal() {
  return (
    <article className="sample-proposal">
      <div className="section-heading">
        <p className="eyebrow">Example proposal</p>
        <h2>What a completed chapter proposal could look like</h2>
      </div>
      <div className="sample-fields">
        <div>
          <strong>Proposed chapter title</strong>
          <p>When the Mission Was Tested: Leading a School Community Through a Difficult Decision</p>
        </div>
        <div>
          <strong>Short chapter overview</strong>
          <p>This chapter will tell the story of a moment when our school had to make a difficult decision that tested the meaning of its mission. It will describe the context, the competing pressures, the leadership choices involved, and the lessons learned about keeping mission and values alive when decisions are complex.</p>
        </div>
        <div>
          <strong>Story proposal</strong>
          <p>The chapter will begin with a real leadership situation from an international school context. The school had a clear mission statement, but a particular decision created tension between what the school said it valued and what different stakeholders expected it to do. The chapter will describe the situation honestly, including the uncertainty, conversations, and trade-offs involved.</p>
          <p>Rather than presenting a simple success story, the chapter will explore what it felt like to lead through the process, what helped the team stay connected to the mission, and where the experience revealed gaps between language and practice. It will include practical examples of how leaders used dialogue, reflection, and evidence to make decisions that were more closely aligned with the school’s stated values.</p>
          <p>The chapter will draw lightly on leadership thinking about values-led decision-making and organisational culture, but the main focus will remain on the lived experience. It will close with lessons that other international school leaders could use when mission, vision, and real-world pressures come into conflict.</p>
        </div>
        <div>
          <strong>Author biography</strong>
          <p>Alex Morgan is an international school leader with experience in school improvement, strategic planning, and staff development. Their professional interests include values-led leadership, school culture, and helping leadership teams turn mission statements into meaningful everyday practice.</p>
        </div>
      </div>
    </article>
  );
}

function AuthPrompt({ isSignedIn }: { isSignedIn: boolean }) {
  return <div className="notice">{isSignedIn ? "You are signed in. Open the Author tab to submit or review your proposal." : "Sign in with Google above to create your author profile and submit a proposal."}</div>;
}

function AuthorView({
  messages,
  messagesError,
  issues,
  book,
  userName,
  userEmail,
  chapter,
  agreement,
  agreementAcceptance,
  peerReviewSettings,
  peerReviewAssignments
}: {
  messages: AuthorMessage[];
  messagesError?: boolean;
  issues: MagazineIssue[];
  book: BookRecord;
  userName?: string | null;
  userEmail?: string | null;
  chapter?: ChapterRecord;
  agreement?: BookAgreementRecord;
  agreementAcceptance?: AgreementAcceptanceRecord;
  peerReviewSettings?: PeerReviewSettingsRecord;
  peerReviewAssignments: PeerReviewAssignmentRecord[];
}) {
  const reviewerAssignments = userEmail
    ? peerReviewAssignments.filter((assignment) => singleRecord(assignment.reviewer)?.email?.toLowerCase() === userEmail.toLowerCase())
    : [];
  const reviewerOnly=!chapter && reviewerAssignments.length>0;
  const workflow = draftWorkflow(chapter);
  const proposalApproved = Boolean(chapter && (chapter.status === "approved" || !chapter.stage.includes("proposal")));
  const pendingUpload=useRef<{key:string;sessionId:string;path:string;token:string;contentType:string;uploaded:boolean}|null>(null);
  const [uploadState, uploadAction,uploadPending] = useActionState(async (_previous:{success:boolean;error:string;stage:string},formData:FormData)=>{
    try {
      const file=formData.get('manuscript');
      if(!(file instanceof File)) return {success:false,error:'Choose a Word manuscript before uploading.',stage:''};
      try {manuscriptMetadata(file.name,file.size);} catch(error) {return {success:false,error:error instanceof Error?error.message:'Invalid file.',stage:''};}
      const bookId=String(formData.get('book_id') ?? '');const chapterId=String(formData.get('chapter_id') ?? '');const stage=String(formData.get('draft_stage') ?? '');
      const key=JSON.stringify([chapterId,stage,file.name,file.size,file.lastModified]);
      if(pendingUpload.current?.key!==key) {
        const prepared=await prepareDirectDraft({bookId,chapterId,stage,fileName:file.name,size:file.size,notes:String(formData.get('response_to_feedback') ?? '')});
        if('error' in prepared) return {success:false,error:prepared.error || 'Could not prepare upload.',stage:''};
        pendingUpload.current={key,...prepared,uploaded:false};
      }
      const ticket=pendingUpload.current;
      if(!ticket) return {success:false,error:'Please select the manuscript and try again.',stage:''};
      if(!ticket.uploaded) {
        const {error}=await createBrowserSupabaseClient().storage.from('chapter-drafts').uploadToSignedUrl(ticket.path,ticket.token,file,{contentType:ticket.contentType});
        if(error) {
          const recovered=await finishDirectDraft(ticket.sessionId);
          if('error' in recovered) return {success:false,error:`The Word file could not be uploaded: ${error.message}`,stage:''};
          pendingUpload.current=null;return {success:true,error:'',stage};
        }
        ticket.uploaded=true;
      }
      const result=await finishDirectDraft(ticket.sessionId);
      if('error' in result) return {success:false,error:result.error || 'The upload could not be recorded. Retry to finish saving this file.',stage:''};
      pendingUpload.current=null;return {success:true,error:'',stage};
    }
    catch(error) { return {success:false,error:draftUploadError(error),stage:''}; }
  }, { success: false, error: "", stage: "" });
  const production=singleRecord(chapter?.chapter_production);
  const draftLabel = workflow.uploadStage === "final_materials" ? "Third / final draft" : workflow.uploadStage === "second_draft" ? "Second draft" : "First draft";
  const hasProposal = Boolean(chapter);
  const showProposalForm=canEditProposal(chapter) && !reviewerOnly && (Boolean(chapter) || callIsOpen(book));
  const submissions = [...(chapter?.submissions ?? [])].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
  const hasDraftFile = submissions.some((submission) => (submission.submission_files ?? []).length > 0);
  const defaultAuthorTab=reviewerOnly && peerReviewSettings?.is_open?'reviews':showProposalForm?'proposal':workflow.thirdOpen && !workflow.finalDraft ? 'draft' : production?.final_materials_requested_at && !production.biography_received_at ? 'materials' : workflow.secondOpen && !workflow.secondDraft ? 'draft' : !hasDraftFile && workflow.canUpload ? 'draft' : agreement?.is_active && hasDraftFile && !agreementAcceptance ? 'agreement' : 'records';
  const [selectedAuthorTab, setAuthorTab] = useState(defaultAuthorTab);
  const authorTabs = [
    ...(showProposalForm ? [{ id: "proposal", label: hasProposal?'Revise proposal':'Submit proposal', detail: hasProposal?'Revisions requested':'Not submitted' }] : []),
    { id: "draft", label: "Draft upload", detail: workflow.thirdOpen ? workflow.finalDraft ? "Final draft submitted" : "Final draft requested" : workflow.secondDraft ? "Second draft submitted" : workflow.secondOpen ? "Second draft ready to upload" : hasDraftFile ? "First draft submitted" : proposalApproved ? "Ready to upload" : "Awaiting approval" },
    { id: "records", label: "Work & feedback", detail: `${submissions.length} submissions · ${chapter?.reviews?.length ?? 0} decisions` },
    { id: "agreement", label: "Agreement", detail: agreementAcceptance ? "Signed" : agreement?.is_active && hasDraftFile ? "Action required" : "Not yet open" },
    ...(production?.final_materials_requested_at ? [{id:'materials',label:'Final author details',detail:production.biography_received_at?'Received':'Action required'}] : []),
    ...(peerReviewSettings?.is_open ? [{ id: "reviews", label: "Peer review", detail: "Open assignments" }] : [])
  ];
  const visibleAuthorTabs=reviewerOnly?authorTabs.filter(tab=>tab.id==='reviews'):authorTabs;
  const authorTab=visibleAuthorTabs.some(tab=>tab.id===selectedAuthorTab)?selectedAuthorTab:defaultAuthorTab;
  const releasedPackets = (chapter?.peer_review_feedback_packets ?? []).filter((packet) => packet.status === 'sent').sort((a,b) => String(b.sent_at).localeCompare(String(a.sent_at)));


  return (
    <section className="author-view">
      <div className="panel author-summary">
        <div>
          <p className="eyebrow">Author dashboard</p>
          <h2>{book.title}</h2>
          <p>Signed in as <strong>{userName || userEmail}</strong></p>
        </div>
        <span className={hasProposal ? statusClass(chapter?.status ?? "pending_review") : "pill pending-review"}>
          {reviewerOnly ? "Assigned reviewer" : hasProposal ? displayStatus(chapter?.status ?? "pending_review") : "Proposal not submitted"}
        </span>
      </div>
      <section className="author-next-step">
        <div><p className="eyebrow">Your next step</p><h3>{defaultAuthorTab==='reviews'?'Complete your assigned peer reviews':defaultAuthorTab==='draft'?`Upload your ${draftLabel.toLowerCase()}`:defaultAuthorTab==='proposal'?hasProposal?'Revise your proposal':'Submit your proposal':defaultAuthorTab==='agreement'?'Review and sign your agreement':defaultAuthorTab==='materials'?'Submit your final author details':chapter?.status==='pending_review'?'Your proposal is awaiting an editorial decision':'View your submitted work and feedback'}</h3></div>
        <button type="button" onClick={()=>setAuthorTab(defaultAuthorTab)}>{defaultAuthorTab==='reviews'?'Open peer review':defaultAuthorTab==='draft'?'Upload draft':defaultAuthorTab==='agreement'?'Open agreement':defaultAuthorTab==='materials'?'Open author details':defaultAuthorTab==='proposal'?'Open proposal':'Open work & feedback'}</button>
      </section>
      <nav className="author-task-nav" aria-label="Author tasks">
        {visibleAuthorTabs.map((tab) => <button key={tab.id} type="button" data-state={/action required|requested|ready to upload|^ready/i.test(tab.detail)?'action':/signed|submitted|received/i.test(tab.detail)?'complete':'info'} aria-pressed={authorTab === tab.id} className={authorTab === tab.id ? "active" : ""} onClick={() => setAuthorTab(tab.id)}><strong>{tab.label}</strong><small>{tab.detail}</small></button>)}
      </nav>
      {releasedPackets.length ? <div className="notice" role="status">Your editor has shared {releasedPackets.length === 1 ? 'peer-review feedback' : `${releasedPackets.length} peer-review feedback packets`} with you. <button type="button" onClick={() => { setAuthorTab('records'); requestAnimationFrame(() => document.getElementById('author-feedback')?.scrollIntoView({ block: 'start' })); }}>Read your reviews</button></div> : null}
      <div className="author-grid compact-author-grid" data-section={authorTab}>
        <section className="panel author-deadlines"><div className="section-heading"><p className="eyebrow">Project dates</p><h2>Deadlines</h2></div><DeadlineStrip book={book} /></section>
        {showProposalForm ? <section className="panel proposal-panel">
          <div className="section-heading">
            <p className="eyebrow">{hasProposal?'Proposal revision':'Getting started'}</p>
            <h2>{hasProposal?'Revise your proposal':book.project_type === "magazine" ? "Submit article proposal" : "Submit chapter proposal"}</h2>
          </div>
          {proposalApproved ? (
            <div className="notice">Your proposal is approved. <button type="button" onClick={() => setAuthorTab("draft")}>Open draft upload</button></div>
          ) : (
            <form action={submitProposal}>
              <input type="hidden" name="book_id" value={book.id} />
              {book.project_type === "magazine" ? <label>Magazine issue<select name="issue_id" required><option value="">Select an issue</option>{issues.map((issue) => <option value={issue.id} key={issue.id}>{issue.title}</option>)}</select></label> : null}
              <p className="muted">Submit your proposed chapter title and a short story-led summary. Draft manuscript upload will unlock after approval.</p>
              <div className="proposal-form-grid">
                <label>Proposed chapter title<input name="title" required placeholder="Enter your proposed chapter title" defaultValue={chapter?.title ?? ""} /></label>
                <label>Short chapter overview<textarea name="abstract" placeholder="Briefly introduce the leadership story or experience you want to write about." defaultValue={chapter?.abstract ?? ""} /></label>
                <label>Story proposal<textarea name="proposal_outline" required placeholder="Describe the real experience, why it matters, what others could learn from it, and any light research or leadership ideas you may connect to it." defaultValue={chapter?.proposal_outline ?? ""} /></label>
                <label>Author biography<textarea name="biography" placeholder="Add the biography you want the editor to hold with your chapter." defaultValue={chapter?.submissions?.[0]?.author_biography ?? ""} /></label>
              </div>
              <button className="primary" type="submit">{hasProposal ? "Update proposal" : "Submit proposal"}</button>
            </form>
          )}
        </section> : null}
        <section className="panel draft-panel">
          <div className="section-heading"><p className="eyebrow">Manuscript upload</p><h2>{draftLabel} manuscript</h2></div>
          {workflow.canUpload ? (
            <form action={uploadAction} onReset={event=>event.preventDefault()} className="draft-upload-form">
              <input type="hidden" name="book_id" value={book.id} />
              <input type="hidden" name="chapter_id" value={chapter?.id ?? ""} />
              <input type="hidden" name="draft_stage" value={workflow.uploadStage} />
              <p className="muted">{workflow.thirdOpen ? "Upload your third/final draft addressing the editorial feedback. All earlier versions are kept." : workflow.secondOpen ? "Upload your revised second draft and describe how you addressed the reviews. Your first draft remains in your submission history." : hasDraftFile ? "You can upload a newer version if the editor has asked for an updated first draft." : "Upload your first draft manuscript as a Microsoft Word document."}</p>
              {workflow.thirdOpen ? <p className="muted">Final draft deadline: {formatDate(book.final_materials_deadline)}</p> : workflow.secondOpen ? <p className="muted">Second draft deadline: {formatDate(book.second_draft_deadline)}</p> : null}
              <label>Word manuscript<input name="manuscript" type="file" disabled={uploadPending} accept=".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required /></label>
              <label>Notes or response to feedback<textarea name="response_to_feedback" disabled={uploadPending} placeholder="Optional: tell the editor what you have changed, or add any context for this draft." /></label>
              <DraftUploadButton stage={workflow.uploadStage} hasDraftFile={workflow.thirdOpen ? workflow.finalDraft : workflow.secondOpen ? workflow.secondDraft : hasDraftFile} />
              {uploadState.error ? <p role="alert">{uploadState.error}</p> : null}
              {uploadState.success ? <p className="notice" role="status">{displayStatus(uploadState.stage)} saved successfully. Earlier versions have been kept.</p> : null}
            </form>
          ) : (
            <div className="empty-state">
              <h2>{proposalApproved ? "Upload closed for this stage" : "Locked until proposal approval"}</h2>
              <p className="muted">{proposalApproved ? "Contact the editor if you need to submit another revision." : "You will be able to upload your Word manuscript here once your proposal has been approved."}</p>
            </div>
          )}
        </section>
        <section className="panel submissions-panel">
          <div className="section-heading">
            <p className="eyebrow">Your records</p>
            <h2>Submitted work and feedback</h2>
            <p className="muted">This is the work ChapterFlow currently has recorded against your author profile.</p>
          </div>
          <ReviewHistory reviews={chapter?.reviews ?? []} />
          {hasProposal ? <details className="submitted-proposal"><summary>View submitted proposal{chapter?.stage.includes('proposal')?` · ${displayStatus(chapter.status)}`:''}</summary><h3>{chapter?.title}</h3>{chapter?.abstract?<p>{chapter.abstract}</p>:null}{chapter?.proposal_outline?<p>{chapter.proposal_outline}</p>:null}{chapter?.status==='pending_review'?<p className="muted">Your proposal is with the editor. Draft upload opens after approval.</p>:null}</details> : null}
          <div id="author-feedback"><h3>Reviews shared by your editor</h3>{releasedPackets.length ? releasedPackets.map((packet, index) => <details open={index === 0} className="received-review-text" key={packet.id}><summary>Peer review feedback · {formatDate(packet.sent_at)}</summary><pre>{packet.body}</pre></details>) : <p className="muted">No peer reviews have been released to you yet.</p>}</div>
          <div><h3>Messages sent to you</h3>{messagesError ? <p role="alert">Messages could not be loaded. Please refresh or contact the editor.</p> : messages.length ? messages.map((message) => <details className="received-review-text" key={message.id}><summary>{message.subject} · {formatDate(message.sent_at)}</summary><pre>{message.body}</pre></details>) : <p className="muted">No sent messages are recorded here yet.</p>}</div>
          {submissions.length ? (
            <div className="submission-list">
              {submissions.map((submission) => (
                <article className="submission-card" key={submission.id}>
                  <div className="submission-card-header">
                    <div>
                      <p className="eyebrow">{displayStatus(submission.stage)}</p>
                      <h3>{submission.title || chapter?.title || "Submitted chapter work"}</h3>
                    </div>
                    <span>{formatDate(submission.created_at)}</span>
                  </div>
                  {submission.id === chapter?.editorial_submission_id ? <span className="pill approved">Selected for editorial review</span> : null}
                  {submission.abstract ? <p><strong>Overview</strong>{submission.abstract}</p> : null}
                  {submission.proposal_outline ? <p><strong>Proposal</strong>{submission.proposal_outline}</p> : null}
                  {submission.response_to_feedback ? <p><strong>Response to feedback</strong>{submission.response_to_feedback}</p> : null}
                  {(submission.submission_files ?? []).length ? (
                    <div className="file-list">
                      {(submission.submission_files ?? []).map((file) => {
                        return (
                          <div className="file-row" key={file.id}>
                            <span>{file.file_name}</span>
                            <a className="button-link" href={fileHref(file)} target="_blank" rel="noreferrer">View file</a>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <h2>No submissions recorded yet</h2>
              <p className="muted">Once you submit a proposal or draft through ChapterFlow, it will appear here.</p>
            </div>
          )}
        </section>
        {peerReviewSettings?.is_open ? (
          <PeerReviewAuthorPanel settings={peerReviewSettings} assignments={reviewerAssignments} />
        ) : null}
        <AuthorAgreementPanel book={book} chapter={chapter} agreement={agreement} acceptance={agreementAcceptance} userName={userName} userEmail={userEmail} hasDraftFile={hasDraftFile} />
        {chapter && production?.final_materials_requested_at ? <section className="panel author-materials"><FinalAuthorMaterials chapterId={chapter.id} production={production}/></section> : null}
      </div>
    </section>
  );
}

function AuthorAgreementPanel({
  book,
  chapter,
  agreement,
  acceptance,
  userName,
  userEmail,
  hasDraftFile
}: {
  book: BookRecord;
  chapter?: ChapterRecord;
  agreement?: BookAgreementRecord;
  acceptance?: AgreementAcceptanceRecord;
  userName?: string | null;
  userEmail?: string | null;
  hasDraftFile: boolean;
}) {
  const canSign = Boolean(chapter && agreement && hasDraftFile);

  return (
    <section className="panel agreement-panel">
      <div className="section-heading">
        <p className="eyebrow">Author agreement</p>
        <h2>Contribution and publication licence</h2>
        <p className="muted">This records your agreement inside ChapterFlow, so no separate paper collation is needed.</p>
      </div>
      {acceptance ? (
        <div className="notice">Agreement signed by {acceptance.signature_name} on {formatDate(acceptance.accepted_at)}.</div>
      ) : !chapter ? (
        <EmptyState title="Agreement not available yet" message="Submit a proposal first. Once your chapter is active and the agreement is opened for this project, it will appear here." />
      ) : !hasDraftFile ? (
        <EmptyState title="Agreement opens after first draft upload" message="The publication agreement will be signed after your first draft has been submitted, so it connects to the correct chapter record." />
      ) : !agreement ? (
        <EmptyState title="Agreement not configured" message="The editor has not opened the project agreement yet. When it is ready, you will be able to read and sign it here." />
      ) : (
        <>
          <AgreementText book={book} agreement={agreement} chapterTitle={chapter.title} authorName={userName || userEmail || "Author"} />
          <form action={acceptAuthorAgreement} className="agreement-sign-form">
            <input type="hidden" name="agreement_id" value={agreement.id} />
            <input type="hidden" name="book_id" value={book.id} />
            <input type="hidden" name="chapter_id" value={chapter.id} />
            <fieldset className="checklist-field">
              <legend>Author confirmations</legend>
              {agreementConfirmations.map((confirmation) => (
                <label className="check-row" key={confirmation}>
                  <input type="checkbox" name="confirmations" value={confirmation} required />
                  <span>{confirmation}</span>
                </label>
              ))}
            </fieldset>
            <div className="form-grid">
              <label>Typed signature<input name="signature_name" required defaultValue={userName ?? ""} placeholder="Type your full name" /></label>
              <label>Email<input name="author_email" required type="email" defaultValue={userEmail ?? ""} /></label>
              <label>Institution / organisation<input name="institution" placeholder="Your institution or organisation" /></label>
              <label>LYIS membership, if applicable<input name="lyis_membership" placeholder="Member / Not currently a member / Prefer not to say" /></label>
            </div>
            <AcceptAgreementButton disabled={!canSign} />
          </form>
        </>
      )}
    </section>
  );
}

function AgreementText({
  book,
  agreement,
  chapterTitle,
  authorName
}: {
  book: BookRecord;
  agreement: BookAgreementRecord;
  chapterTitle: string;
  authorName: string;
}) {
  return (
    <div className="agreement-text">
      <div className="agreement-cover">
        <strong>{agreement.title}</strong>
        <p><b>Edited Volume:</b> {book.title}</p>
        <p><b>Chapter:</b> {chapterTitle}</p>
        <p><b>Author:</b> {authorName}</p>
        <p><b>Publisher:</b> {agreement.publisher}</p>
        <p><b>Lead Editor:</b> {agreement.lead_editor}</p>
        <p><b>Strategic Partner:</b> {agreement.strategic_partner}</p>
        <p><b>Agreement version:</b> {agreement.version}</p>
      </div>
      <div className="agreement-section-list">
        {agreementSections.map((section, index) => (
          <article className="agreement-section" key={section.title}>
            <h3>{index + 1}. {section.title}</h3>
            <p>{section.body}</p>
          </article>
        ))}
      </div>
    </div>
  );
}

function AcceptAgreementButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return <button className="primary" disabled={disabled || pending} type="submit">{pending ? "Saving signed agreement..." : "Accept and sign agreement"}</button>;
}

function PeerReviewAuthorPanel({
  settings,
  assignments
}: {
  settings: PeerReviewSettingsRecord;
  assignments: PeerReviewAssignmentRecord[];
}) {
  const [selectedAssignmentId, setSelectedAssignmentId] = useState(assignments[0]?.id ?? "");
  const selectedAssignment = assignments.find((assignment) => assignment.id === selectedAssignmentId) ?? assignments[0];
  const completedCount = assignments.filter((assignment) => assignment.peer_reviews?.length || assignment.status === "completed").length;

  return (
    <section className="panel peer-review-panel">
      <div className="section-heading">
        <p className="eyebrow">Blind peer review</p>
        <h2>Peer review reading room</h2>
        <p className="muted">Work through each assigned chapter in a focused review space. Author names are hidden in this reviewer view.</p>
      </div>
      <div className="peer-review-guidance">
        <strong>Review deadline: {formatDate(selectedAssignment?.review_deadline ?? singleRecord(selectedAssignment?.batch)?.review_deadline ?? settings.review_deadline)} · {completedCount}/{assignments.length} submitted</strong>
        <p>{settings.instructions || "Focus on helping the author strengthen the chapter structure, connection to Mission Integrity, clarity of the story, practical value, and use of supporting evidence."}</p>
      </div>
      {assignments.length ? (
        <div className="peer-review-workspace">
          <nav className="peer-review-queue" aria-label="Assigned chapter tabs">
            {assignments.map((assignment, index) => (
              <PeerReviewAssignmentSummary
                assignment={assignment}
                index={index}
                isSelected={selectedAssignment?.id === assignment.id}
                key={assignment.id}
                onSelect={() => setSelectedAssignmentId(assignment.id)}
              />
            ))}
          </nav>
          {assignments.map((assignment,index)=><div className="peer-assignment-workspace" hidden={selectedAssignment?.id!==assignment.id} key={assignment.id}><PeerReviewReadingRoom assignment={assignment} index={index} active={selectedAssignment?.id===assignment.id}/></div>)}
        </div>
      ) : (
        <EmptyState title="No peer review assignments yet" message="When the editor assigns chapters to you, they will appear here." />
      )}
    </section>
  );
}

function DraftUploadButton({ hasDraftFile, stage = "first_draft" }: { hasDraftFile: boolean; stage?: string }) {
  const { pending } = useFormStatus();
  return <button className="primary" disabled={pending} type="submit">{pending ? "Uploading draft..." : hasDraftFile ? "Upload updated draft" : stage === "final_materials" ? "Upload third / final draft" : stage === "second_draft" ? "Upload second draft" : "Upload first draft"}</button>;
}

function PeerReviewAssignmentSummary({
  assignment,
  index,
  isSelected,
  onSelect
}: {
  assignment: PeerReviewAssignmentRecord;
  index: number;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const chapter = singleRecord(assignment.chapter);
  const existingReview = assignment.peer_reviews?.[0];

  return (
    <button aria-pressed={isSelected} className={`peer-review-queue-item ${isSelected ? "selected" : ""}`} onClick={onSelect} type="button">
      <span>Assigned chapter {index + 1}</span>
      <strong>{chapter?.title || "Untitled chapter"}</strong>
      <small className={statusClass(existingReview ? "complete" : assignment.status)}>{existingReview ? "Review submitted" : assignment.peer_review_drafts?.length ? "Progress saved" : displayStatus(assignment.status)}</small>
    </button>
  );
}

function PeerReviewReadingRoom({ assignment, index, active }: { assignment: PeerReviewAssignmentRecord; index: number; active:boolean }) {
  const [mobilePane,setMobilePane]=useState('read');
  const chapter = singleRecord(assignment.chapter);
  const existingReview = assignment.peer_reviews?.[0];
  const approvedReviewCopy = latestApprovedReviewCopy(chapter);

  return (
    <article className="peer-reading-room">
      <div className="peer-reading-header">
        <div>
          <p className="eyebrow">Reading room · Assigned chapter {index + 1}</p>
          <h3>{chapter?.title || "Untitled chapter"}</h3>
          <p className="muted">Read the chapter alongside your feedback. Save progress to return later, or submit when complete.</p>
        </div>
        <span className={statusClass(existingReview ? "complete" : assignment.status)}>{existingReview ? "Review submitted" : displayStatus(assignment.status)}</span>
      </div>
      <nav className="reading-mode-switch" aria-label="Reading room view"><button type="button" aria-pressed={mobilePane==='read'} onClick={()=>setMobilePane('read')}>Read chapter</button><button type="button" aria-pressed={mobilePane==='review'} onClick={()=>setMobilePane('review')}>Write review</button></nav>
      <div className="peer-reading-layout" data-pane={mobilePane}>
        {approvedReviewCopy ? <ReviewDocumentReader key={approvedReviewCopy.id} fileId={approvedReviewCopy.id} active={active}/> : <section className="peer-document-panel review-reader-pane"><p role="status">No approved anonymised copy is available. Please contact the editor.</p></section>}
        <PeerReviewForm key={assignment.id} assignment={assignment} existingReview={existingReview} />
      </div>
    </article>
  );
}

function PeerReviewForm({ assignment, existingReview }: { assignment: PeerReviewAssignmentRecord; existingReview?: PeerReviewRecord }) {
  const [reviewState, reviewAction] = useActionState(submitPeerReview, { success: false, error: "", warning: "", mode: "" });
  const formReview={...existingReview,...assignment.peer_review_drafts?.[0]?.fields};
  return (
    <form action={reviewAction} onReset={(event) => event.preventDefault()} className="peer-review-form peer-reading-form">
      <input type="hidden" name="assignment_id" value={assignment.id} />
      <input type="hidden" name="chapter_id" value={assignment.chapter_id} />
      <fieldset className="checklist-field">
        <legend>Required chapter structure check</legend>
        <p className="muted">Tick each expected section that is clearly present. Use the written response to identify what is missing, underdeveloped, or out of sequence.</p>
        {chapterStructureItems.map((item) => (
          <label className="check-row" key={item}>
            <input type="checkbox" name="structure_items" value={item} defaultChecked={formReview.structure_items?.includes(item)} />
            <span>{item}</span>
          </label>
        ))}
      </fieldset>
      <label>Structure rating<select name="structure_rating" required defaultValue={formReview.structure_rating ?? ""}><option value="">Select one</option><option value="strong_structure">Strong structure</option><option value="minor_improvements">Mostly clear, minor improvements needed</option><option value="needs_clearer_organisation">Needs clearer organisation</option><option value="significant_restructuring">Significant restructuring needed</option></select></label>
      <label>Structure feedback<textarea name="structure_feedback" required minLength={120} defaultValue={formReview.structure_feedback ?? ""} placeholder="Identify any required sections that are missing, underdeveloped, or out of sequence. Explain what the author should add, move, or strengthen so the chapter follows the expected structure. Please write at least two sentences." /></label>
      <label>Mission Integrity alignment<select name="mission_alignment_rating" required defaultValue={formReview.mission_alignment_rating ?? ""}><option value="">Select one</option><option value="strongly_aligned">Strongly aligned</option><option value="mostly_aligned">Mostly aligned</option><option value="partly_aligned">Partly aligned</option><option value="needs_clearer_alignment">Needs clearer alignment</option></select></label>
      <label>Mission Integrity feedback<textarea name="mission_alignment_feedback" required minLength={120} defaultValue={formReview.mission_alignment_feedback ?? ""} placeholder="Explain how the chapter connects to mission, integrity, values-led leadership, or the wider purpose of the book. Describe where this connection is strongest and where it could be made clearer." /></label>
      <label>Flow and reader journey<select name="flow_rating" required defaultValue={formReview.flow_rating ?? ""}><option value="">Select one</option><option value="very_clear">Very clear and easy to follow</option><option value="mostly_clear">Mostly clear</option><option value="needs_clearer_links">Some sections need clearer links</option><option value="difficult_to_follow">Difficult to follow</option></select></label>
      <label>Flow feedback<textarea name="flow_feedback" required minLength={120} defaultValue={formReview.flow_feedback ?? ""} placeholder="Describe how the chapter moves from idea to idea. Identify any gaps, repetition, unclear transitions, or sections where the reader may need more guidance." /></label>
      <label>Story, voice, and field experience<select name="story_rating" required defaultValue={formReview.story_rating ?? ""}><option value="">Select one</option><option value="strong_authentic_engaging">Strong, authentic, and engaging</option><option value="good_with_development">Good story with some development needed</option><option value="interesting_needs_detail">Interesting but needs more detail</option><option value="story_unclear">Story or lived experience is unclear</option></select></label>
      <label>Story feedback<textarea name="story_feedback" required minLength={120} defaultValue={formReview.story_feedback ?? ""} placeholder="Explain how the chapter presents a real leadership story or field-based experience. Describe what makes the story authentic, useful, or engaging, and where the author could add more detail or clarity." /></label>
      <label>Writing standard and accessibility<select name="writing_rating" required defaultValue={formReview.writing_rating ?? ""}><option value="">Select one</option><option value="clear_engaging_ready">Clear, engaging, and publication-ready</option><option value="minor_edits">Clear overall, with minor edits needed</option><option value="needs_editing">Understandable but needs editing</option><option value="significant_improvement">Needs significant improvement</option></select></label>
      <label>Writing feedback<textarea name="writing_feedback" required minLength={120} defaultValue={formReview.writing_feedback ?? ""} placeholder="Describe the standard of the writing and how accessible it is for school leaders. Identify where the author should simplify, clarify, strengthen, or make the writing more engaging." /></label>
      <label>Anonymity and contextual confidentiality<select name="anonymity_rating" required defaultValue={formReview.anonymity_rating ?? ""}><option value="">Select one</option><option value="no_concerns">No anonymity concerns identified</option><option value="minor_anonymising">Minor details may need anonymising</option><option value="several_details">Several contextual details need attention</option><option value="significant_concerns">Significant anonymity/confidentiality concerns</option></select></label>
      <label>Anonymity feedback<textarea name="anonymity_feedback" required minLength={120} defaultValue={formReview.anonymity_feedback ?? ""} placeholder="Identify any names, roles, locations, institutional details, events, timelines, or contextual clues that could make people or places identifiable. Suggest what could be anonymised, softened, generalised, or removed while preserving the value of the story." /></label>
      <label>Top three actions<textarea name="recommendations" required minLength={120} defaultValue={formReview.recommendations ?? ""} placeholder="List the top three actions the author should take next. Please make them specific and usable." /></label>
      <label>Overall recommendation<select name="overall_recommendation" defaultValue={formReview.overall_recommendation ?? "revise_and_resubmit"}><option value="minor_revisions">Minor revisions</option><option value="revise_and_resubmit">Revise and strengthen</option><option value="major_revisions">Major revisions needed</option><option value="ready_for_editorial_review">Ready for editorial review</option></select></label>
      <PeerReviewSubmitButton hasExistingReview={Boolean(existingReview)} />
      {reviewState.error ? <p role="alert">{reviewState.error}</p> : null}
      {reviewState.success ? <p className="notice" role="status">{reviewState.mode==="draft"?"Progress saved. Submit the review when you are ready to share it with the editor.":"Your review has been submitted successfully."}</p> : null}
      {reviewState.warning ? <p role="alert">{reviewState.warning}</p> : null}
    </form>
  );
}

function PeerReviewSubmitButton({ hasExistingReview }: { hasExistingReview: boolean }) {
  const { pending } = useFormStatus();
  return <div className="review-save-actions"><button disabled={pending} type="submit" name="_action" value="save_progress" formNoValidate>{pending?"Saving...":"Save progress"}</button><button className="primary" disabled={pending} type="submit" name="_action" value="submit">{pending ? "Saving review..." : hasExistingReview ? "Update submitted review" : "Submit peer review"}</button></div>;
}

function AdminView({
  reviewBatches,
  book,
  books,
  chapters,
  stats,
  peerReviewSettings,
  peerReviewAssignments,
  agreement,
  agreementAcceptances,
  isSuperAdmin
}: {
  reviewBatches: ReviewBatch[];
  book: BookRecord;
  books: BookRecord[];
  chapters: ChapterRecord[];
  stats: Array<{ label: string; value: number }>;
  peerReviewSettings?: PeerReviewSettingsRecord;
  peerReviewAssignments: PeerReviewAssignmentRecord[];
  agreement?: BookAgreementRecord;
  agreementAcceptances: AgreementAcceptanceRecord[];
  isSuperAdmin: boolean;
}) {
  const approvedChapters = chapters.filter((chapter) => chapter.status === "approved" || !chapter.stage.includes("proposal"));
  const [adminTab, setAdminTab] = useState<"tracking" | "call" | "authors" | "proposals" | "peer-review" | "agreements" | "workflow">("tracking");
  const adminTabs = [
    { id: "tracking", label: "Chapter tracking" },
    { id: "proposals", label: "Proposals" },
    { id: "peer-review", label: "Peer review" },
    { id: "agreements", label: "Agreements" },
    { id: "authors", label: "Authors & email" },
    { id: "call", label: "Call settings" },
    { id: "workflow", label: "Workflow" }
  ] as const;

  return (
    <section className="admin-page">
      <div className="panel admin-hero">
        <div className="section-heading">
          <p className="eyebrow">Admin Control Centre</p>
          <h2>{book.title}</h2>
          <p className="muted">Use the tabs to work in one focused admin space at a time: proposals, peer review, author emails, public call settings, and workflow tracking.</p>
        </div>
        <div className="stat-grid admin-metrics">{stats.map((stat) => <div className="stat" key={stat.label}><strong>{stat.value}</strong><span>{stat.label}</span></div>)}</div>
        <div className="admin-tabs" aria-label="Admin sections">
          {adminTabs.map((tab) => (
            <button key={tab.id} className={adminTab === tab.id ? "active" : ""} onClick={() => setAdminTab(tab.id)} type="button">
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="admin-tab-panel">
        {adminTab === 'tracking' ? <ChapterTracker chapters={chapters} assignments={peerReviewAssignments} batches={reviewBatches} required={peerReviewSettings?.required_review_count ?? 2} acceptances={agreementAcceptances} agreementId={agreement?.id} onOpenPeerReview={()=>setAdminTab('peer-review')}/> : null}
        {adminTab === "proposals" ? <ReviewWorkspace title="Admin Proposal Board" book={book} chapters={chapters} canDecide /> : null}
        {adminTab === "peer-review" ? <PeerReviewAdminPanel batches={reviewBatches} book={book} chapters={chapters} settings={peerReviewSettings} assignments={peerReviewAssignments} /> : null}
        {adminTab === "agreements" ? <AgreementAdminPanel book={book} chapters={approvedChapters} agreement={agreement} acceptances={agreementAcceptances} /> : null}
        {adminTab === "authors" ? <ApprovedAuthorsPanel book={book} chapters={approvedChapters} /> : null}
        {adminTab === "call" ? <CallSettingsForm book={book.id ? book : undefined} hasBooks={books.length > 0} canCreate={isSuperAdmin} /> : null}
        {adminTab === "workflow" ? <WorkflowPanel book={book} stats={stats} /> : null}
      </div>
    </section>
  );
}

function AgreementAdminPanel({
  book,
  chapters,
  agreement,
  acceptances
}: {
  book: BookRecord;
  chapters: ChapterRecord[];
  agreement?: BookAgreementRecord;
  acceptances: AgreementAcceptanceRecord[];
}) {
  const acceptanceByChapter = new Map(acceptances.map((acceptance) => [acceptance.chapter_id, acceptance]));

  return (
    <div className="admin-tools agreement-admin">
      <div>
        <h3>Project author agreement</h3>
        <p className="muted">Configure the agreement once for this project, then track which authors have signed it from their ChapterFlow dashboard.</p>
      </div>
      <form action={saveProjectAgreement}>
        <input type="hidden" name="book_id" value={book.id} />
        <input type="hidden" name="agreement_id" value={agreement?.id ?? ""} />
        <div className="form-grid">
          <label>Agreement title<input name="title" defaultValue={agreement?.title ?? "Author Contribution and Publication Licence Agreement"} /></label>
          <label>Publisher<input name="publisher" defaultValue={agreement?.publisher ?? "Embark Education"} /></label>
          <label>Strategic partner<input name="strategic_partner" defaultValue={agreement?.strategic_partner ?? "Leading Your International School (LYIS)"} /></label>
          <label>Lead editor<input name="lead_editor" defaultValue={agreement?.lead_editor ?? "Dr Megel R. Barker"} /></label>
          <label>Status<select name="is_active" defaultValue={agreement?.is_active === false ? "inactive" : "active"}><option value="active">Active for author signing</option><option value="inactive">Inactive</option></select></label>
        </div>
        <button className="primary" type="submit">{agreement ? "Save agreement settings" : "Create agreement for this project"}</button>
      </form>
      <div className="agreement-preview">
        <AgreementText book={book} agreement={agreement ?? {
          id: "",
          book_id: book.id,
          version: 1,
          title: "Author Contribution and Publication Licence Agreement",
          publisher: "Embark Education",
          strategic_partner: "Leading Your International School (LYIS)",
          lead_editor: "Dr Megel R. Barker",
          is_active: true,
          created_at: ""
        }} chapterTitle="{{chapter_title}}" authorName="{{author_name}}" />
      </div>
      <div className="chapter-table agreement-table">
        <div className="table-row table-head"><span>Chapter</span><span>Author</span><span>Email</span><span>Agreement</span><span>Accepted</span></div>
        {chapters.length ? chapters.map((chapter) => {
          const acceptance = acceptanceByChapter.get(chapter.id);
          return (
            <div className="table-row" key={chapter.id}>
              <span>{chapter.title}</span>
              <span>{chapter.profiles?.full_name || "Author"}</span>
              <span>{chapter.profiles?.email || "No email"}</span>
              <span className={acceptance ? "pill complete" : "pill pending-review"}>{acceptance ? "Signed" : "Not signed"}</span>
              <span>{acceptance ? formatDate(acceptance.accepted_at) : "Waiting"}</span>
            </div>
          );
        }) : <div className="empty-table"><strong>No active authors yet</strong><span>Approved authors and draft-stage chapters will appear here.</span></div>}
      </div>
    </div>
  );
}

function ApprovedAuthorsPanel({ book, chapters }: { book: BookRecord; chapters: ChapterRecord[] }) {
  const approvedAuthors = chapters
    .map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      name: chapter.profiles?.full_name || "Author",
      email: chapter.profiles?.email || ""
    }))
    .filter((author) => author.email);
  const emailList = approvedAuthors.map((author) => author.email).join(", ");
  const mailtoHref = emailList ? `mailto:?bcc=${encodeURIComponent(emailList)}&subject=${encodeURIComponent("ChapterFlow update for approved authors")}` : "";
  const [bulkTemplateId, setBulkTemplateId] = useState("october-author-meeting");
  const [bulkAudience, setBulkAudience] = useState("current_authors");
  const secondDraftAuthors = chapters.filter((chapter) => chapter.status !== "rejected" && hasSubmittedSecondDraft(chapter) && chapter.profiles?.email)
    .filter((chapter, index, all) => all.findIndex((entry) => entry.profiles?.email?.toLowerCase() === chapter.profiles?.email?.toLowerCase()) === index);
  const isDraftReminder = ["one-week-first-draft-reminder", "first-draft-extension", "first-draft-november-15"].includes(bulkTemplateId);
  const selectedTemplate = reviewEmailTemplates.find((template) => template.id === bulkTemplateId) ?? reviewEmailTemplates[0];

  async function copyEmails() {
    if (!emailList) return;
    await navigator.clipboard.writeText(emailList);
  }

  return (
    <div className="admin-tools approved-authors">
      <div>
        <h3>Approved authors</h3>
        <p className="muted">{approvedAuthors.length ? `${approvedAuthors.length} approved author${approvedAuthors.length === 1 ? "" : "s"} with email addresses.` : "Approved author emails will appear here."}</p>
      </div>
      {approvedAuthors.length ? (
        <>
          <div className="author-contact-list">
            {approvedAuthors.map((author) => (
              <div className="author-contact" key={author.id}>
                <strong>{author.name}</strong>
                <span>{author.email}</span>
                <small>{author.title}</small>
              </div>
            ))}
          </div>
          <textarea readOnly value={emailList} aria-label="Approved author email addresses" />
          <div className="button-row">
            <button type="button" onClick={copyEmails}>Copy email list</button>
            <a className="button-link" href={mailtoHref}>Open email draft</a>
          </div>
        </>
      ) : null}
      <form action={sendBulkAuthorEmail} className="bulk-email-form">
        <div>
          <h3>Send personalised email to authors</h3>
          <p className="muted">This sends one separate email per author using the selected template and personalises placeholders such as {"{{author_name}}"} and {"{{chapter_title}}"}.</p>
        </div>
        <input type="hidden" name="book_id" value={book.id} />
        <input type="hidden" name="email_template_name" value={selectedTemplate.label} />
        <input type="hidden" name="email_subject" value={selectedTemplate.subject} />
        <input type="hidden" name="email_template_body" value={selectedTemplate.body} />
        <div className="form-grid">
          <label>Audience<select name="audience" value={isDraftReminder ? "awaiting_first_draft" : bulkAudience} onChange={(event) => setBulkAudience(event.target.value)}><option value="awaiting_first_draft">Approved authors who have not uploaded a draft</option>{!isDraftReminder ? <><option value="current_authors">Current approved authors</option><option value="second_drafts">Authors with a submitted second draft ({secondDraftAuthors.length})</option><option value="first_drafts">Authors with first drafts / draft stage</option><option value="all_proposals">All active proposal authors</option></> : null}</select></label>
          <label>Email template<select value={bulkTemplateId} onChange={(event) => { setBulkTemplateId(event.target.value); if (event.target.value === "author-publication-licence-agreement") setBulkAudience("second_drafts"); }}>{reviewEmailTemplates.map((template) => <option key={template.id} value={template.id}>{template.label}</option>)}</select></label>
        </div>
        {!isDraftReminder && bulkAudience === "second_drafts" ? <div className="email-draft"><strong>{secondDraftAuthors.length} recipients with second drafts submitted</strong>{secondDraftAuthors.length ? <ul>{secondDraftAuthors.map((chapter) => <li key={chapter.id}>{chapter.profiles?.full_name || "Author"} - {chapter.profiles?.email}</li>)}</ul> : <p>No authors have uploaded a second draft yet.</p>}</div> : null}
        <label>Additional note<textarea name="additional_message" placeholder="Optional: add a short note to include beneath the selected template for every author." /></label>
        <div className="email-draft">
          <strong>Bulk email preview</strong>
          <p><strong>Subject:</strong> {selectedTemplate.subject}</p>
          <pre>{selectedTemplate.body}</pre>
        </div>
        <BulkEmailButton disabled={!book.id || (!isDraftReminder && bulkAudience === "second_drafts" ? !secondDraftAuthors.length : !approvedAuthors.length)} />
      </form>
    </div>
  );
}

function BulkEmailButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return <button className={`primary notify-button ${pending ? "sending" : ""}`} disabled={disabled || pending} type="submit">{pending ? "Sending personalised emails..." : "Send personalised email to selected authors"}</button>;
}

function ReviewBatchBuilder({ bookId, chapters, onCreated }: { bookId: string; chapters: ChapterRecord[]; onCreated: (id: string) => void }) {
  const [batchMode,setBatchMode]=useState<'standard'|'editor_pair'>('standard');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [reviewCount, setReviewCount] = useState(2);
  const [confirmed, setConfirmed] = useState(false);
  const [state, action, pending] = useActionState(createPeerReviewBatch, { success: false, error: "", batchId: "" });
  useEffect(() => { if (state.success && state.batchId) onCreated(state.batchId); }, [state, onCreated]);
  const selected = chapters.filter((chapter) => selectedIds.includes(chapter.id)).map((chapter) => chapter.id);
  const effectiveCount=batchMode==='editor_pair'?2:reviewCount;
  const preview = previewReviewBatch(selected, effectiveCount,batchMode);
  function participantName(id: string) {
    const chapter = chapters.find((entry) => entry.id === id);
    return chapter?.profiles?.full_name || chapter?.profiles?.email || "Author";
  }
  return <form action={action} className="review-batch-builder" onSubmit={(event) => { if (!window.confirm("Create this batch with only the selected participants? Existing batches will stay unchanged. No email is sent yet.")) event.preventDefault(); }}>
    <h3>Create a new review batch</h3>
    <input type="hidden" name="book_id" value={bookId} />
    <div className="form-grid">
      <label>Batch name<input name="batch_name" required placeholder="Second intake" /></label>
      <label>Review deadline<input name="batch_deadline" type="date" required /></label>
      <label>Batch type<select name="batch_mode" value={batchMode} onChange={event=>{setBatchMode(event.target.value as 'standard'|'editor_pair');setConfirmed(false);}}><option value="standard">Authors review each other</option><option value="editor_pair">Two authors + me as editor</option></select></label>
      <label>Reviews per chapter<select name="batch_review_count" value={effectiveCount} disabled={batchMode==='editor_pair'} onChange={(event) => { setReviewCount(Number(event.target.value)); setConfirmed(false); }}><option value="2">Two</option><option value="3">Three</option></select></label>
    </div>
    {batchMode==='editor_pair'?<p className="muted">Select exactly two authors. They review each other; you receive both chapters as the second reviewer. Your editorial decision remains separate.</p>:null}
    <fieldset className="checklist-field"><legend>Select ready, unassigned participants ({selected.length})</legend>
      {chapters.map((chapter) => <label className="check-row" key={chapter.id}><input type="checkbox" name="chapter_ids" value={chapter.id} checked={selected.includes(chapter.id)} disabled={pending} onChange={(event) => { setSelectedIds(event.target.checked ? [...selected, chapter.id] : selected.filter((id) => id !== chapter.id)); setConfirmed(false); }} /><span>{participantName(chapter.id)} · {chapter.title}</span></label>)}
      {!chapters.length ? <p className="muted">No unassigned chapters are ready. Submit first drafts and approve their anonymised copies to include them here.</p> : null}
    </fieldset>
    {preview.length ? <section className="peer-coverage-list"><h3>Assignment preview</h3>{[...selected,...(batchMode==='editor_pair'?['editor']:[])].map((id) => <div key={id}><strong>{id==='editor'?'You (editor)':participantName(id)} reviews:</strong><ul>{preview.filter((entry) => entry.reviewerChapterId === id).map((entry) => <li key={entry.chapterId}>{chapters.find((chapter) => chapter.id === entry.chapterId)?.title}</li>)}</ul></div>)}<p className="muted">{selected.length} authors{batchMode==='editor_pair'?' + you as editor':''} · {preview.length} assignments · {effectiveCount} reviews per chapter</p></section> : <p className="muted">{batchMode==='editor_pair'?'Select exactly two authors to preview the four assignments.':`Select at least ${reviewCount+1} participants to preview assignments.`}</p>}
    <label className="check-row"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>I have checked the participants and assignment preview.</span></label>
    <button className="primary" disabled={pending || !preview.length || !confirmed} type="submit">{pending ? "Creating batch..." : "Create batch and assignments"}</button>
    {state.error ? <p role="alert">{state.error}</p> : null}
    {state.success ? <p className="notice" role="status">Batch created. Select it in Review group and send its invitations when ready.</p> : null}
  </form>;
}

function PeerReviewAdminPanel({
  batches,
  book,
  chapters,
  settings,
  assignments: allAssignments
}: {
  batches: ReviewBatch[];
  book: BookRecord;
  chapters: ChapterRecord[];
  settings?: PeerReviewSettingsRecord;
  assignments: PeerReviewAssignmentRecord[];
}) {
  const [batchFilter, setBatchFilter] = useState("all");
  const activeBatch = batches.find((batch) => batch.id === batchFilter);
  const assignments = activeBatch ? allAssignments.filter((assignment) => assignment.batch_id === activeBatch.id) : allAssignments;
  const [emailState, emailAction, emailPending] = useActionState(sendPeerReviewBatchEmails, { success: false, error: "" });
  const [reminderState, reminderAction, reminderPending] = useActionState(async (_previous: { sent: number; error: string; done: boolean }, formData: FormData) => {
    try { const result = await sendPeerReviewReminders(formData); return { ...result, done: true }; }
    catch (error) { return { sent: 0, done: false, error: error instanceof Error ? error.message : 'Reminder sending could not be confirmed. Check send records before retrying.' }; }
  }, { sent: 0, error: '', done: false });
  const [selectedChapterId, setSelectedChapterId] = useState(chapters[0]?.id ?? "");
  const [peerSection, setPeerSection] = useState(assignments.length ? "progress" : "copies");
  const [settingsState, settingsAction, settingsPending] = useActionState(savePeerReviewSettings, { success: false, error: "", isOpen: null });
  const [reviewStatus, setReviewStatus] = useState(settings?.is_open ? "open" : "closed");
  useEffect(() => { setReviewStatus(settings?.is_open ? "open" : "closed"); }, [book.id, settings?.is_open]);
  useEffect(() => { if (settingsState.success && settingsState.isOpen !== null) setReviewStatus(settingsState.isOpen ? "open" : "closed"); }, [settingsState]);
  const requiredReviewCount = activeBatch?.required_review_count ?? settings?.required_review_count ?? 2;
  const chapterCoverage = chapters.map((chapter) => {
    const chapterAssignments = assignments.filter((assignment) => assignment.chapter_id === chapter.id);
    const completed = chapterAssignments.filter((assignment) => assignment.peer_reviews?.length || assignment.status === "completed").length;
    return { chapter, assigned: chapterAssignments.length, completed };
  }).filter(({ chapter }) => !activeBatch || assignments.some((assignment) => assignment.chapter_id === chapter.id));
  const selectedChapter = chapters.find((chapter) => chapter.id === selectedChapterId) ?? chapters[0];
  const incompleteAssignments = assignments.filter((assignment) => !assignment.peer_reviews?.length && assignment.status !== "completed");
  const reminderAssignments = assignments.filter(needsReviewReminder);
  const readyChapters = chapters.filter((chapter) => reviewReadiness(chapter,[])===null);
  const unassignedChapters = chapters.filter((chapter) => reviewReadiness(chapter,allAssignments)===null);
  const excludedChapters = chapters.filter((chapter) => reviewReadiness(chapter,allAssignments)!==null);
  const reviewerIds = [...new Set([...(activeBatch ? [] : readyChapters.map((chapter) => chapter.author_id).filter((id): id is string => Boolean(id))), ...assignments.map((assignment) => assignment.reviewer_id)])];
  const feedbackChapters = chapters.filter((chapter) => !activeBatch || assignments.some((assignment) => assignment.chapter_id === chapter.id));
  const packetChapter = feedbackChapters.find((chapter) => chapter.id === selectedChapterId) ?? feedbackChapters[0];
  const receivedReviews = assignments.filter((assignment) => assignment.peer_reviews?.length);
  const peerSections = [
    { id: "progress", label: "Progress" },
    { id: "copies", label: "Anonymised copies" },
    { id: "assignments", label: "Assignments" },
    { id: "received", label: `Received reviews (${receivedReviews.length})` },
    { id: "feedback", label: "Feedback packet" },
    { id: "settings", label: "Settings" }
  ];
  function openReview(chapterId: string) {
    setSelectedChapterId(chapterId);
    setPeerSection("feedback");
    requestAnimationFrame(() => document.getElementById("peer-review-packet")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  return (
    <div className="admin-tools peer-admin">
      <div>
        <h3>Blind peer review</h3>
        <p className="muted">Only authors with a submitted first draft and an approved anonymised copy join this batch. Existing assignments and completed reviews are retained.</p>
        <p className="muted">{settings?.is_open ? "Open to reviewers" : "Closed to reviewers"} · Deadline: {formatDate(activeBatch?.review_deadline ?? settings?.review_deadline)} · {assignments.length} assigned · {receivedReviews.length} reviews received</p>
      </div>
      <nav className="peer-section-tabs" aria-label="Peer review sections">
        {peerSections.map((section) => <button type="button" key={section.id} aria-pressed={peerSection === section.id} className={peerSection === section.id ? "active" : ""} onClick={() => setPeerSection(section.id)}>{section.label}</button>)}
      </nav>
      <label>Review group<select value={batchFilter} onChange={(event) => setBatchFilter(event.target.value)}><option value="all">All batches</option>{batches.map((batch) => <option value={batch.id} key={batch.id}>{batch.name} · {formatDate(batch.review_deadline)}</option>)}</select></label>
      <section hidden={peerSection !== "assignments"} className="peer-coverage-list peer-section">
        <ManualReviewerAssigner bookId={book.id} chapters={readyChapters} assignments={allAssignments}/>
        <ReviewBatchBuilder bookId={book.id} chapters={unassignedChapters} onCreated={setBatchFilter} />
        <details><summary>Why other chapters are not selectable ({excludedChapters.length})</summary>{excludedChapters.map(chapter=><p key={chapter.id}><strong>{chapter.profiles?.full_name || 'Author'} · {chapter.title}</strong><br/>{reviewReadiness(chapter,allAssignments)}</p>)}</details>
      </section>
      <section hidden={peerSection !== "progress"} className="table-panel peer-section">
        <h3>Reviewer progress</h3>
        <div className="chapter-table">
          <div className="table-row table-head"><span>Reviewer</span><span>Email</span><span>Assigned</span><span>Completed</span><span>Outstanding</span></div>
          {reviewerIds.map((id) => {
            const own = chapters.find((chapter) => chapter.author_id === id)?.profiles;
            const person = own ?? singleRecord(assignments.find((assignment) => assignment.reviewer_id === id)?.reviewer);
            const work = assignments.filter((assignment) => assignment.reviewer_id === id);
            const done = work.filter((assignment) => assignment.status === "completed" || assignment.peer_reviews?.length).length;
            return <div className="table-row" key={id}><span>{person?.full_name || "Reviewer"}</span><span>{person?.email || ""}</span><span>{work.length}</span><span>{done}</span><span>{work.length - done}</span></div>;
          })}
          {!reviewerIds.length ? <p className="muted">Reviewer progress appears here when chapters are ready or assignments exist.</p> : null}
        </div>
      </section>
      <section hidden={peerSection !== "received"} className="peer-coverage-list peer-section">
        <h3>Received reviews ({receivedReviews.length})</h3>
        <p className="muted">These are reviews people have written. Open the reviewed chapter to read its feedback.</p>
        {receivedReviews.map((assignment) => {
          const reviewedChapter = chapters.find((chapter) => chapter.id === assignment.chapter_id) ?? singleRecord(assignment.chapter);
          const reviewer = singleRecord(assignment.reviewer);
          return <div className="file-row" key={assignment.id}><div><strong>{reviewedChapter?.title || "Reviewed chapter"}</strong><p className="muted">Reviewed by {reviewer?.full_name || reviewer?.email || "Reviewer"}</p></div><button type="button" onClick={() => openReview(assignment.chapter_id)}>Read review</button></div>;
        })}
        {!receivedReviews.length ? <p className="muted">No review text has loaded for this project yet. Completed assignment counts alone do not confirm that feedback is available.</p> : null}
        {assignments.some((assignment) => assignment.status === "completed" && !assignment.peer_reviews?.length) ? <p role="alert">Some assignments are marked completed but their review text has not loaded. Check review access in Supabase before asking reviewers to resubmit.</p> : null}
      </section>
      <form hidden={peerSection !== "settings"} className="peer-section" action={settingsAction}>
        <input type="hidden" name="book_id" value={book.id} />
        <p className="muted">Saved status: {settings ? settings.is_open ? "Open to reviewers" : "Closed to authors" : "Not configured"}</p>
        <label>Peer review status<select name="is_open" value={reviewStatus} disabled={settingsPending} onChange={(event) => setReviewStatus(event.target.value)}><option value="closed">Closed to authors</option><option value="open">Open to reviewers</option></select></label>
        {settingsPending ? <input type="hidden" name="is_open" value={reviewStatus} /> : null}
        <label>Required reviews per chapter<select name="required_review_count" defaultValue={String(requiredReviewCount)}><option value="2">Two reviews</option><option value="3">Three reviews</option></select></label>
        <label>Review deadline<input type="date" name="review_deadline" defaultValue={settings?.review_deadline ?? ""} /></label>
        <label>Reviewer guidance<textarea name="instructions" defaultValue={settings?.instructions ?? "Please provide constructive, specific feedback on structure, alignment with Mission Integrity, clarity of the story, practical value for other leaders, and light use of evidence."} /></label>
        <button className="primary" disabled={settingsPending} type="submit">{settingsPending ? "Saving settings..." : "Save peer review settings"}</button>
        {settingsState.error ? <p role="alert">{settingsState.error}</p> : null}
        {settingsState.success && settingsState.isOpen === (reviewStatus === "open") ? <p className="notice" role="status">Saved and verified: peer review is {settingsState.isOpen ? "open to reviewers" : "closed to authors"}.</p> : null}
      </form>
      <div hidden={peerSection !== "copies"} className="peer-prep-grid peer-section">
        <div className="peer-coverage-list">
          <strong>Anonymised review copy preparation</strong>
          {chapters.length ? chapters.map((chapter) => {
            const reviewCopy = latestApprovedReviewCopy(chapter);
            return (
              <button className={`peer-coverage-row ${selectedChapter?.id === chapter.id ? "selected" : ""}`} key={chapter.id} onClick={() => setSelectedChapterId(chapter.id)} type="button">
                <span>{chapter.title}</span>
                <small>{reviewCopy ? `${reviewReadiness(chapter,[]) ?? 'Ready for blind review'} · ${reviewCopy.file_name}` : "Needs anonymised review copy"}</small>
              </button>
            );
          }) : <p className="muted">Approved chapters will appear here when they are ready for peer review preparation.</p>}
        </div>
        {selectedChapter ? <AnonymisedReviewCopyForm book={book} chapter={selectedChapter} /> : null}
      </div>
      <div hidden={peerSection !== "assignments"} className="peer-admin-actions peer-section">
        <form action={emailAction} onSubmit={(event) => { if (!window.confirm("Send invitations only to unnotified reviewers in this batch?")) event.preventDefault(); }}>
          <input type="hidden" name="book_id" value={book.id} />
          <input type="hidden" name="batch_id" value={activeBatch?.id ?? ""} />
          <input type="hidden" name="_action" value="notify" />
          <p className="muted">Choose a review group above to email its invitations. Other batches are not contacted.</p>
          <button className="primary" disabled={!activeBatch || emailPending || !settings?.is_open} type="submit">{emailPending ? "Sending invitations..." : "Send batch invitations"}</button>
          {emailState.error ? <p role="alert">{emailState.error}</p> : null}
          {emailState.success ? <p role="status">Batch invitations sent. Already-notified assignments were skipped.</p> : null}
        </form>
        <form action={reminderAction} onSubmit={(event) => { if (!window.confirm(`Send one reminder per outstanding assignment in this batch (${reminderAssignments.length})? Completed and unnotified assignments will be skipped.`)) event.preventDefault(); }}>
          <input type="hidden" name="book_id" value={book.id} />
          <input type="hidden" name="batch_id" value={activeBatch?.id ?? ""} />
          <p className="muted">Reminders go only to previously notified reviewers with an outstanding review. Email sent means accepted for sending, not confirmed delivery to their inbox.</p>
          {activeBatch ? reminderAssignments.map((assignment) => <p key={assignment.id}>{singleRecord(assignment.reviewer)?.full_name || singleRecord(assignment.reviewer)?.email} · {singleRecord(assignment.chapter)?.title || 'Assigned chapter'} · Due {formatDate(assignment.review_deadline ?? activeBatch.review_deadline)} · Invitation sent {formatDate(assignment.notified_at)} · Last reminder {assignment.reminder_sent_at ? formatDate(assignment.reminder_sent_at) : 'Not sent'}</p>) : <p>Select a review batch above to see its reminder recipients.</p>}
          <button className={`notify-button ${reminderPending ? 'sending' : ''}`} disabled={!activeBatch || !reminderAssignments.length || reminderPending || !settings?.is_open} type="submit">{reminderPending ? 'Sending reminders...' : 'Send reminders for outstanding reviews'}</button>
          {reminderState.done ? <p role="status">{reminderState.sent} reminder emails accepted for sending.</p> : null}
          {reminderState.error ? <p role="alert">{reminderState.error}</p> : null}
        </form>
      </div>
      <div hidden={peerSection !== "progress"} className="peer-coverage-list peer-section">
        <strong>Review coverage</strong>
        {chapterCoverage.length ? chapterCoverage.map(({ chapter, assigned, completed }) => (
          <button className={`peer-coverage-row ${selectedChapter?.id === chapter.id ? "selected" : ""}`} key={chapter.id} onClick={() => openReview(chapter.id)} type="button">
            <span>{chapter.title}</span>
            <small>{assigned}/{requiredReviewCount} assigned · {completed}/{requiredReviewCount} submitted</small>
          </button>
        )) : <p className="muted">Approved chapters will appear here when they are ready for peer review.</p>}
      </div>
      <section hidden={peerSection !== "feedback"} className="peer-section peer-feedback-section">
        <label>Chapter<select value={packetChapter?.id ?? ""} onChange={(event) => setSelectedChapterId(event.target.value)}>{feedbackChapters.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}</select></label>
        {packetChapter ? <PeerReviewPacketEditor key={packetChapter.id} chapter={packetChapter} assignments={assignments.filter((assignment) => assignment.chapter_id === packetChapter.id)} requiredReviewCount={requiredReviewCount} /> : <p className="muted">No chapters are available yet.</p>}
      </section>
      <div hidden={peerSection !== "assignments"} className="email-draft peer-section">
        <strong>Assignment email template</strong>
        <p>Batch invitations include the assigned chapters, the batch deadline, reviewer guidance and a link to ChapterFlow.</p>
        <strong>Late reminder template</strong>
        <p>The reminder asks reviewers to complete outstanding reviews, names the assigned chapter, repeats the deadline, and invites them to contact the editorial team if there is a problem.</p>
      </div>
    </div>
  );
}

function AnonymisedReviewCopyForm({ book, chapter }: { book: BookRecord; chapter: ChapterRecord }) {
  const reviewCopy = latestApprovedReviewCopy(chapter);
  const originalDraft = latestDraftSubmission(chapter, "first_draft");

  return (
    <form action={uploadAnonymisedReviewCopy} className="peer-review-copy-form">
      <input type="hidden" name="book_id" value={book.id} />
      <input type="hidden" name="chapter_id" value={chapter.id} />
      <div>
        <h3>Review copy for blind peer review</h3>
        <p className="muted">Upload the checked anonymised Word copy. Reviewers will see this file only, not the original author draft.</p>
      </div>
      {originalDraft?.submission_files?.length ? (
        <div className="file-list">
          <strong>Original draft available to admin</strong>
          {originalDraft.submission_files.map((file) => (
            <div className="file-row" key={file.id}>
              <span>{file.file_name}</span>
              <a className="button-link" href={fileHref(file)} target="_blank" rel="noreferrer">Open original</a>
            </div>
          ))}
        </div>
      ) : <p className="muted">No original draft file has been uploaded for this chapter yet.</p>}
      {originalDraft?.submission_files?.map((file) => <AnonymisationEditor key={file.id} fileId={file.id} />)}
      {reviewCopy ? (
        <div className="notice">Approved review copy: <a href={peerReviewFileHref(reviewCopy)} target="_blank" rel="noreferrer">{reviewCopy.file_name}</a></div>
      ) : null}
      <label>Anonymised Word review copy<input name="manuscript" type="file" accept=".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required /></label>
      <label>Editor anonymisation notes<textarea name="notes" placeholder="Optional: record what was removed, softened, or checked before approval." /></label>
      <button className="primary" type="submit">{reviewCopy ? "Replace approved review copy" : "Upload approved anonymised copy"}</button>
    </form>
  );
}

function PeerReviewPacketEditor({
  chapter,
  assignments,
  requiredReviewCount
}: {
  chapter: ChapterRecord;
  assignments: PeerReviewAssignmentRecord[];
  requiredReviewCount: number;
}) {
  const completedAssignments = assignments.filter((assignment) => assignment.peer_reviews?.length);
  const [sendState, sendAction, sending] = useActionState(async (_previous: { sent: boolean; error: string }, formData: FormData) => {
    try {
      await sendPeerReviewFeedbackPacket(formData);
      return { sent: true, error: "" };
    } catch (error) {
      return { sent: false, error: error instanceof Error ? error.message : "Sending could not be confirmed. Check the chapter's send history before trying again." };
    }
  }, { sent: false, error: "" });
  const lastSent = (chapter.peer_review_feedback_packets ?? [])
    .filter((packet) => packet.status === "sent" && packet.sent_at)
    .sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at)))[0];
  return (
    <form action={sendAction} className="peer-packet-editor" id="peer-review-packet" aria-busy={sending} onSubmit={(event) => {
      if (sending || sendState.sent || (lastSent && !window.confirm("Reviews have already been sent to this author. Send another email with the selected reviews?"))) event.preventDefault();
    }}>
      <input type="hidden" name="chapter_id" value={chapter.id} />
      <div>
        <h3>Review packet for author</h3>
        <h2>{chapter.title}</h2>
        <p className="muted">{completedAssignments.length}/{requiredReviewCount} reviews received. Select the reviews to include, edit the author-facing text if needed, then send the anonymised packet.</p>
      </div>
      {lastSent && !sendState.sent ? <div className="notice" role="status">Reviews previously sent to author on {new Date(lastSent.sent_at!).toLocaleString("en-GB")}.</div> : null}
      {sendState.sent ? <div className="notice" role="status">Reviews sent to author. The email was accepted for sending and the chapter's send record has been saved.</div> : null}
      {sendState.error ? <div className="notice" role="alert">{sendState.error}</div> : null}
      {completedAssignments.length ? completedAssignments.map((assignment, index) => {
        const review = assignment.peer_reviews?.[0];
        const reviewer = singleRecord(assignment.reviewer);
        if (!review) return null;
        return (
          <article className="packet-review" key={assignment.id}>
            <details open className="received-review-text">
              <summary>Read Reviewer {index + 1} feedback</summary>
              <p className="muted">Received {formatDate(review.created_at)}</p>
              <pre>{formatPeerReviewForAuthor(review)}</pre>
            </details>
            <label className="check-row">
              <input type="checkbox" name="included_review_ids" value={review.id} defaultChecked />
              <span>Include Reviewer {index + 1} {reviewer?.email ? `(admin only: ${reviewer.email})` : ""}</span>
            </label>
            <label>Author-facing feedback (editable)<textarea name={`edited_review_${review.id}`} defaultValue={formatPeerReviewForAuthor(review)} /></label>
          </article>
        );
      }) : <p className="muted">No completed peer reviews are available for this chapter yet.</p>}
      <button className={`primary notify-button ${sending ? "sending" : ""} ${sendState.sent ? "reviews-sent" : ""}`} disabled={!completedAssignments.length || sending || sendState.sent} type="submit">{sending ? "Sending reviews..." : sendState.sent ? "Reviews sent" : "Send selected anonymised reviews to author"}</button>
    </form>
  );
}

function WorkflowPanel({ book, stats }: { book: BookRecord; stats: Array<{ label: string; value: number }> }) {
  return (
    <section className="panel workflow-panel">
      <div className="section-heading">
        <p className="eyebrow">Workflow overview</p>
        <h2>Project stages and deadlines</h2>
        <p className="muted">Use this page as the simple map of where the book process is heading.</p>
      </div>
      <div className="stat-grid admin-metrics">{stats.map((stat) => <div className="stat" key={stat.label}><strong>{stat.value}</strong><span>{stat.label}</span></div>)}</div>
      <div className="admin-two-column">
        <div className="admin-tools">
          <h3>Deadline sequence</h3>
          <DeadlineStrip book={book} />
          <div className="timeline"><DeadlineList book={book} /></div>
        </div>
        <div className="admin-tools">
          <h3>Editorial stages</h3>
          <div className="stage-list">{workflowStages.map((stage) => <div className="stage" key={stage.name}><span>{stage.name}</span><small>{stage.owner}</small></div>)}</div>
        </div>
      </div>
    </section>
  );
}

function FacilitatorView({
  book,
  chapters,
  stats,
  agreementAcceptances
}: {
  book: BookRecord;
  chapters: ChapterRecord[];
  stats: Array<{ label: string; value: number }>;
  agreementAcceptances: AgreementAcceptanceRecord[];
}) {
  const stageCounts = [
    { label: "Proposal stage", value: chapters.filter((chapter) => chapter.stage.includes("proposal")).length },
    { label: "First drafts", value: chapters.filter((chapter) => chapter.stage === "first_draft").length },
    { label: "Second drafts", value: chapters.filter((chapter) => chapter.stage === "second_draft").length },
    { label: "Final materials", value: chapters.filter((chapter) => chapter.stage === "final_materials" || chapter.stage === "complete").length }
  ];
  const signedAgreementCount = agreementAcceptances.length;

  return (
    <section className="workspace">
      <aside className="panel sidebar">
        <div className="section-heading">
          <p className="eyebrow">Facilitator Overview</p>
          <h2>Read-only project tracking</h2>
          <p className="muted">Facilitators can see projects, proposals, stages, timelines, and decisions. Approval, rejection, and email notifications remain admin-only.</p>
        </div>
        <div className="stat-grid">{stats.map((stat) => <div className="stat" key={stat.label}><strong>{stat.value}</strong><span>{stat.label}</span></div>)}</div>
        <div className="admin-tools">
          <h3>Project timeline</h3>
          <DeadlineStrip book={book} />
        </div>
        <div className="stat-grid">
          {stageCounts.map((stat) => <div className="stat" key={stat.label}><strong>{stat.value}</strong><span>{stat.label}</span></div>)}
          <div className="stat"><strong>{signedAgreementCount}</strong><span>Signed agreements</span></div>
        </div>
      </aside>
      <ReviewWorkspace title="Facilitator Oversight Board" book={book} chapters={chapters} canDecide={false} />
    </section>
  );
}

function CallSettingsForm({ book, hasBooks, canCreate }: { book?: BookRecord; hasBooks: boolean; canCreate: boolean }) {
  const [isCreatingProject, setIsCreatingProject] = useState(!hasBooks);
  const activeBook = isCreatingProject ? undefined : book;

  return (
    <form action={saveCallSettings} className="admin-tools">
      <div className="settings-heading-row">
        <div>
          <h3>{isCreatingProject ? "Create new project" : "Edit selected project"}</h3>
          <p className="muted">{isCreatingProject ? "Start a new book, call for chapters, proceedings, or edited volume inside ChapterFlow." : "You are editing the project currently selected in the top project dropdown."}</p>
        </div>
        {hasBooks && canCreate ? (
          <div className="button-row">
            <button type="button" onClick={() => setIsCreatingProject(false)}>Edit selected project</button>
            <button className="primary" type="button" onClick={() => setIsCreatingProject(true)}>Create new project</button>
          </div>
        ) : null}
      </div>
      <input type="hidden" name="book_id" value={activeBook?.id ?? ""} />
      <label>Project type<select name="project_type" defaultValue={activeBook?.project_type ?? "book"}><option value="book">Edited book</option><option value="magazine">Magazine</option></select></label>
      <label>Book / project title<input name="title" required defaultValue={activeBook?.title ?? ""} placeholder="Example: Leadership With Mission Integrity" /></label>
      <label>Short public welcome<textarea name="call_summary" defaultValue={activeBook?.call_summary ?? (activeBook?.project_type === 'magazine' ? magazineCallSummary : '')} placeholder={activeBook?.project_type === 'magazine' ? magazineCallSummary : "Welcome authors and explain the kind of story-led chapter you are inviting them to propose."} /></label>
      {activeBook?.project_type === 'magazine' ? <label>Contributor guidance<textarea name="author_guidelines" defaultValue={activeBook.author_guidelines || magazineContributorGuidance} /></label> : <input type="hidden" name="author_guidelines" value={activeBook?.author_guidelines ?? ''} />}
      <label>Chapter spaces<input name="chapter_spaces" defaultValue={activeBook?.chapter_spaces ?? ""} placeholder="Example: 12 chapters + 2 reserve spaces" /></label>
      <label>Publication target<input name="publication_target" defaultValue={activeBook?.publication_target ?? ""} placeholder="Example: Planned publication February 2027" /></label>
      <label>Public status<select name="public_status" defaultValue={activeBook?.public_status ?? "draft"}><option value="draft">Draft</option><option value="open">Open</option><option value="closed">Closed</option></select></label>
      <div className="form-grid">
        <label>Proposal due<input name="proposal_deadline" type="date" defaultValue={activeBook?.proposal_deadline ?? ""} /></label>
        <label>Proposal decisions<input name="decision_date" type="date" defaultValue={activeBook?.decision_date ?? ""} /></label>
        <label>First draft due<input name="first_draft_deadline" type="date" defaultValue={activeBook?.first_draft_deadline ?? ""} /></label>
        <label>Second draft due<input name="second_draft_deadline" type="date" defaultValue={activeBook?.second_draft_deadline ?? ""} /></label>
        <label>Final materials due<input name="final_materials_deadline" type="date" defaultValue={activeBook?.final_materials_deadline ?? ""} /></label>
      </div>
      <button className="primary" type="submit">{isCreatingProject ? "Create project" : "Save selected project"}</button>
    </form>
  );
}

function ReviewWorkspace({
  title,
  book,
  chapters,
  canDecide
}: {
  title: string;
  book: BookRecord;
  chapters: ChapterRecord[];
  canDecide: boolean;
}) {
  const [selectedId, setSelectedId] = useState(chapters[0]?.id ?? "");
  const selected = chapters.find((chapter) => chapter.id === selectedId) ?? chapters[0];

  return (
    <section className="proposal-review-page">
      <section className="panel table-panel">
        <div className="section-heading"><p className="eyebrow">Submissions</p><h2>{title}</h2></div>
        <div className="chapter-table">
          <div className="table-row table-head"><span>Chapter</span><span>Author</span><span>Stage</span><span>Status</span><span>Deadline</span></div>
          {chapters.length ? chapters.map((chapter) => (
            <button className={`table-row ${selected?.id === chapter.id ? "selected" : ""}`} key={chapter.id} onClick={() => setSelectedId(chapter.id)}>
              <span>{chapter.title}</span>
              <span>{chapter.profiles?.full_name || chapter.profiles?.email || "Author"}</span>
              <span>{displayStatus(chapter.stage)}</span>
              <span className={statusClass(chapter.status)}>{displayStatus(chapter.status)}</span>
              <span>{formatDate(chapter.current_deadline)}</span>
            </button>
          )) : <div className="empty-table"><strong>No proposals yet</strong><span>Submitted proposals will appear here as soon as authors send them through ChapterFlow.</span></div>}
        </div>
      </section>
      <section className="panel detail-panel review-detail-full">
        {selected ? (
          <>
            <div className="section-heading"><p className="eyebrow">Proposal review</p><h2>{selected.title}</h2></div>
            <div className="meta-list"><p><strong>Author</strong>{selected.profiles?.full_name || selected.profiles?.email || "Author"}</p><p><strong>Current stage</strong>{displayStatus(selected.stage)}</p><p><strong>Deadline</strong>{formatDate(selected.current_deadline)}</p></div>
            <div className="document-preview"><span>Story proposal</span><p>{selected.proposal_outline || selected.abstract || "No proposal text supplied."}</p></div>
            {canDecide ? <AdminDraftUploadForm key={selected.id} book={book} chapter={selected} /> : null}
            <ChapterDraftFiles chapter={selected} canSelect={canDecide} />
            <ReviewHistory reviews={selected.reviews ?? []} />
            {canDecide && selected.stage.includes("proposal") ? <ReviewForm key={selected.id} book={book} chapter={selected} /> : null}
          </>
        ) : (
          <EmptyState title="No proposal selected" message="Once authors submit proposals, you will be able to review them here." />
        )}
      </section>
    </section>
  );
}

function AdminDraftUploadForm({ book, chapter }: { book: BookRecord; chapter: ChapterRecord }) {
  return (
    <form action={adminUploadDraftManuscript} className="admin-tools draft-upload-form">
      <h3>Upload draft for this author</h3>
      <p className="muted">Use this if the author sends you their Word file by email or cannot upload it themselves. The draft will appear on their author profile.</p>
      <input type="hidden" name="book_id" value={book.id} />
      <input type="hidden" name="chapter_id" value={chapter.id} />
      <label>Draft stage<select name="draft_stage" defaultValue={draftWorkflow(chapter).uploadStage}><option value="first_draft">First draft</option><option value="second_draft">Second draft (revised after reviews)</option><option value="final_materials">Third / final draft</option></select></label>
      <label>Word manuscript<input name="manuscript" type="file" accept=".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required /></label>
      <label>Admin note<textarea name="response_to_feedback" placeholder="Optional: add a note such as 'Uploaded by admin on behalf of author after email submission.'" /></label>
      <DraftUploadButton hasDraftFile={Boolean(latestDraftSubmission(chapter)?.submission_files?.length)} />
    </form>
  );
}

function ChapterDraftFiles({ chapter, canSelect = false }: { chapter: ChapterRecord; canSelect?: boolean }) {
  const draftSubmissions = [...(chapter.submissions ?? [])]
    .filter((submission) => submission.stage.includes("draft") || (submission.submission_files ?? []).length)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  return (
    <div className="review-history">
      <strong>Draft manuscript files</strong>
      {draftSubmissions.length ? draftSubmissions.map((submission) => (
        <div className="review-note" key={submission.id}>
          <small>{displayStatus(submission.stage)} · {formatDate(submission.created_at)}</small>
          {submission.id === chapter.editorial_submission_id ? <span className="pill approved">Selected for editorial review</span> : ["second_draft","final_materials"].includes(submission.stage) && canSelect && submission.submission_files?.length ? <form action={selectEditorialDraft}><input type="hidden" name="book_id" value={chapter.book_id} /><input type="hidden" name="chapter_id" value={chapter.id} /><input type="hidden" name="submission_id" value={submission.id} /><button type="submit">Use this draft for editorial review</button></form> : null}
          {submission.response_to_feedback ? <p>{submission.response_to_feedback}</p> : null}
          {(submission.submission_files ?? []).length ? (
            <div className="file-list">
              {(submission.submission_files ?? []).map((file) => (
                <div className="file-row" key={file.id}>
                  <span>{file.file_name}</span>
                  <a className="button-link" href={fileHref(file)} target="_blank" rel="noreferrer">Open draft</a>
                </div>
              ))}
            </div>
          ) : <p className="muted">No file attached to this draft record.</p>}
        </div>
      )) : <p className="muted">No draft manuscript has been uploaded yet.</p>}
    </div>
  );
}

function ReviewHistory({ reviews }: { reviews: ReviewRecord[] }) {
  return (
    <div className="review-history">
      <strong>Decision history</strong>
      {reviews.length ? reviews.map((review) => (
        <div className="review-note" key={review.id}>
          <span className={statusClass(review.decision)}>{displayStatus(review.decision)}</span>
          <small>{formatDate(review.created_at)}</small>
          {review.feedback ? <p>{review.feedback}</p> : null}
        </div>
      )) : <p className="muted">No decisions have been recorded yet.</p>}
    </div>
  );
}

function ReviewForm({ book, chapter }: { book: BookRecord; chapter: ChapterRecord }) {
  const defaultTemplate = chapter.status === "revision_requested" ? "proposal-improvements" : "proposal-approved-first-draft";
  const [decision, setDecision] = useState("approved");
  const [selectedTemplateId, setSelectedTemplateId] = useState(defaultTemplate);
  const [feedback, setFeedback] = useState("");
  const selectedTemplate = reviewEmailTemplates.find((template) => template.id === selectedTemplateId) ?? reviewEmailTemplates[0];

  function updateDecision(nextDecision: string) {
    setDecision(nextDecision);
    if (nextDecision === "approved") setSelectedTemplateId("proposal-approved-first-draft");
    if (nextDecision === "revision_requested") setSelectedTemplateId("proposal-improvements");
    if (nextDecision === "rejected") setSelectedTemplateId("proposal-not-selected");
  }

  return (
    <form action={reviewProposal}>
      <input type="hidden" name="book_id" value={book.id} />
      <input type="hidden" name="chapter_id" value={chapter.id} />
      <input type="hidden" name="email_template_name" value={selectedTemplate.label} />
      <input type="hidden" name="email_subject" value={selectedTemplate.subject} />
      <input type="hidden" name="email_template_body" value={selectedTemplate.body} />
      <label>Decision<select name="decision" value={decision} onChange={(event) => updateDecision(event.target.value)}><option value="approved">Approve proposal</option><option value="revision_requested">Request improvements</option><option value="rejected">Reject proposal</option></select></label>
      <label>Email template<select value={selectedTemplateId} onChange={(event) => setSelectedTemplateId(event.target.value)}>{reviewEmailTemplates.map((template) => <option key={template.id} value={template.id}>{template.label}</option>)}</select></label>
      <label>Additional feedback to author<textarea name="feedback" value={feedback} onChange={(event) => setFeedback(event.target.value)} placeholder="Add specific feedback for this author. It will be added beneath the selected template." /></label>
      <div className="email-draft">
        <strong>Email preview</strong>
        <p><strong>Subject:</strong> {selectedTemplate.subject}</p>
        <pre>{selectedTemplate.body}</pre>
        {feedback ? <p><strong>Additional feedback:</strong><br />{feedback}</p> : null}
        <p>Approved proposals move to first draft and show the first draft deadline: {formatDate(book.first_draft_deadline)}.</p>
      </div>
      <ReviewButtons />
    </form>
  );
}

function ReviewButtons() {
  const { pending } = useFormStatus();

  return (
    <div className="button-row">
      <button disabled={pending} type="submit" name="_action" value="save">
        {pending ? "Saving..." : "Save decision only"}
      </button>
      <button className={`primary notify-button ${pending ? "sending" : ""}`} disabled={pending} type="submit" name="_action" value="notify">
        {pending ? "Sending notification..." : "Save and send notification"}
      </button>
    </div>
  );
}

function DeadlineStrip({ book }: { book: BookRecord }) {
  return (
    <div className="date-strip">
      <span><strong>Proposal</strong>{formatDate(book.proposal_deadline)}</span>
      <span><strong>First draft</strong>{formatDate(book.first_draft_deadline)}</span>
      <span><strong>Final</strong>{formatDate(book.final_materials_deadline)}</span>
    </div>
  );
}

function DeadlineList({ book }: { book: BookRecord }) {
  const deadlines = [
    ["Submit proposal by", book.proposal_deadline],
    ["Proposal decision by", book.decision_date],
    ["First draft due", book.first_draft_deadline],
    ["Second draft due", book.second_draft_deadline],
    ["Final materials due", book.final_materials_deadline]
  ];

  return <ol>{deadlines.map(([label, date]) => <li key={label}><strong>{label}</strong> {formatDate(date)}</li>)}</ol>;
}

function EmptyState({ title, message }: { title: string; message: string }) {
  return <div className="empty-state"><p className="eyebrow">Waiting for data</p><h2>{title}</h2><p className="muted">{message}</p></div>;
}
