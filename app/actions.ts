"use server";

import { hasSubmittedSecondDraft } from '@/lib/second-draft-recipients';
import { callIsOpen } from '@/lib/public-projects';
import { needsReviewReminder } from '@/lib/reviewer-reminders';

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canEditProposal, draftWorkflow } from "@/lib/draft-workflow";
import { reviewProgressFields } from "@/lib/review-progress";

type ReviewDecision = "approved" | "revision_requested" | "rejected";

function formatDate(date?: string | null) {
  if (!date) return "to be confirmed";
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(date));
}

function displayDecision(decision: ReviewDecision) {
  if (decision === "approved") return "Approved";
  if (decision === "revision_requested") return "Improvements requested";
  return "Not accepted";
}

function getSiteUrl() {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL;
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return "https://chapterflow.xyz";
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;")
    .replaceAll("\n", "<br />");
}

function applyEmailPlaceholders(value: string, placeholders: Record<string, string>) {
  return Object.entries(placeholders).reduce(
    (current, [key, replacement]) => current.replaceAll(`{{${key}}}`, replacement),
    value
  );
}

function formValues(formData: FormData, key: string) {
  return formData.getAll(key).filter((value): value is string => typeof value === "string" && value.trim().length > 0);
}

async function sendResendEmail({
  to,
  subject,
  text,
  html
}: {
  to: string;
  subject: string;
  text: string;
  html: string;
}) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM || "ChapterFlow <onboarding@resend.dev>";
  const replyTo = process.env.EMAIL_REPLY_TO || "editor@chapterflow.xyz";

  if (!apiKey) {
    throw new Error("RESEND_API_KEY is not set. Add it in Vercel Environment Variables before sending notifications.");
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from,
      to,
      reply_to: replyTo,
      subject,
      text,
      html
    })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Resend could not send the email: ${body}`);
  }
}

async function getSignedInProfile() {
  const supabase = await createClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("You must be signed in to do that.");
  }

  const { data: profile, error } = await supabase.from("profiles").select("id, role").eq("id", user.id).single();

  if (error || !profile) {
    throw new Error("Your contributor profile could not be found.");
  }

  const { data: owner } = await supabase.rpc("is_admin");
  const { data: memberships } = await supabase.from("project_members").select("role").eq("user_id", user.id);
  const effectiveRole = owner ? "admin" : memberships?.some((member) => member.role === "admin") ? "editor" : "author";
  return { supabase, user, profile: { ...profile, role: effectiveRole }, isSuperAdmin: Boolean(owner) };
}

function textValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

async function requireProjectEditor(supabase: Awaited<ReturnType<typeof createClient>>, formData: FormData) {
  let bookId = textValue(formData, "book_id");
  const chapterId = textValue(formData, "chapter_id");
  if (chapterId) {
    const { data: chapter } = await supabase.from("chapters").select("book_id").eq("id", chapterId).single();
    if (!chapter || (bookId && chapter.book_id !== bookId)) throw new Error("This chapter is not in the selected project.");
    bookId = chapter.book_id;
  }
  const { data: allowed } = bookId ? await supabase.rpc("can_edit_project", { b: bookId }) : await supabase.rpc("is_admin");
  if (!allowed) throw new Error("You do not have editor access to this project.");
}

function optionalDate(formData: FormData, key: string) {
  const value = textValue(formData, key);
  return value || null;
}

function getDraftFile(formData: FormData) {
  const file = formData.get("manuscript");

  if (!(file instanceof File) || file.size === 0) {
    throw new Error("Please choose a Word document before uploading your draft.");
  }

  const allowedTypes = [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/msword"
  ];
  const fileName = file.name || "chapter-draft.docx";
  const lowerFileName = fileName.toLowerCase();

  if (!lowerFileName.endsWith(".docx") && !lowerFileName.endsWith(".doc")) {
    throw new Error("Please upload your manuscript as a Microsoft Word file (.docx or .doc).");
  }

  if (file.type && !allowedTypes.includes(file.type)) {
    throw new Error("Please upload your manuscript as a Microsoft Word file (.docx or .doc).");
  }

  if (file.size > 20 * 1024 * 1024) {
    throw new Error("Please upload a file smaller than 20MB.");
  }

  return { file, fileName };
}

async function saveDraftUpload({
  supabase,
  bookId,
  chapterId,
  authorId,
  chapterTitle,
  responseToFeedback,
  file,
  fileName,
  draftStage
}: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  bookId: string;
  chapterId: string;
  authorId: string;
  chapterTitle: string;
  responseToFeedback: string;
  file: File;
  fileName: string;
  draftStage: "first_draft" | "second_draft" | "final_materials";
}) {
  const { data: book } = await supabase
    .from("books")
    .select("second_draft_deadline, final_materials_deadline")
    .eq("id", bookId)
    .maybeSingle();

  const { data: submission, error: submissionError } = await supabase
    .from("submissions")
    .insert({
      chapter_id: chapterId,
      submitted_by: authorId,
      stage: draftStage,
      title: chapterTitle,
      response_to_feedback: responseToFeedback
    })
    .select("id")
    .single();

  if (submissionError || !submission) {
    throw new Error(submissionError?.message ?? "The draft submission could not be created.");
  }

  const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, "-");
  const storagePath = `${bookId}/${chapterId}/${authorId}/${Date.now()}-${safeFileName}`;
  const { error: uploadError } = await supabase.storage
    .from("chapter-drafts")
    .upload(storagePath, file, {
      contentType: file.type || "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      upsert: false
    });

  if (uploadError) {
    await supabase.from("submissions").delete().eq("id", submission.id);
    throw new Error(uploadError.message);
  }

  const { error: fileError } = await supabase.from("submission_files").insert({
    submission_id: submission.id,
    storage_path: storagePath,
    file_name: fileName,
    content_type: file.type || null,
    byte_size: file.size
  });

  if (fileError) {
    await supabase.storage.from("chapter-drafts").remove([storagePath]);
    await supabase.from("submissions").delete().eq("id", submission.id);
    throw new Error(fileError.message);
  }

  const { error: updateError } = await supabase
    .from("chapters")
    .update({
      stage: draftStage,
      status: "submitted",
      current_deadline: draftStage === "final_materials" ? null : draftStage === "second_draft" ? book?.final_materials_deadline ?? null : book?.second_draft_deadline ?? null,
      updated_at: new Date().toISOString()
    })
    .eq("id", chapterId);

  if (updateError) {
    throw new Error(updateError.message);
  }
}

export async function saveCallSettings(formData: FormData) {
  const { supabase, user, isSuperAdmin } = await getSignedInProfile();
  await requireProjectEditor(supabase, formData);

  const bookId = textValue(formData, "book_id");
  if (!bookId && !isSuperAdmin) throw new Error("Only the platform owner can create projects.");
  const payload = {
    project_type: textValue(formData, "project_type") === "magazine" ? "magazine" : "book",
    title: textValue(formData, "title") || "Untitled edited book",
    subtitle: textValue(formData, "subtitle") || "Call for chapter proposals",
    description: textValue(formData, "description"),
    call_summary: textValue(formData, "call_summary"),
    author_guidelines: textValue(formData, "author_guidelines"),
    chapter_spaces: textValue(formData, "chapter_spaces"),
    publication_target: textValue(formData, "publication_target"),
    public_status: textValue(formData, "public_status") || "draft",
    proposal_deadline: optionalDate(formData, "proposal_deadline"),
    decision_date: optionalDate(formData, "decision_date"),
    first_draft_deadline: optionalDate(formData, "first_draft_deadline"),
    second_draft_deadline: optionalDate(formData, "second_draft_deadline"),
    final_materials_deadline: optionalDate(formData, "final_materials_deadline")
  };

  const response = bookId
    ? await supabase.from("books").update(payload).eq("id", bookId)
    : await supabase.from("books").insert({ ...payload, editor_id: user.id });

  if (response.error) {
    throw new Error(response.error.message);
  }

  revalidatePath("/");
}

export async function manageProjectMember(formData: FormData) {
  const { supabase, isSuperAdmin } = await getSignedInProfile();
  if (!isSuperAdmin) throw new Error("Only the platform owner can assign project teams.");
  const bookId = textValue(formData, "book_id");
  const email = textValue(formData, "email").toLowerCase();
  const role = textValue(formData, "role");
  if (!bookId || !["admin", "facilitator", "remove"].includes(role)) throw new Error("Choose a project role.");
  const { data: person, error } = await supabase.from("profiles").select("id").ilike("email", email).single();
  if (error || !person) throw new Error("Ask this person to sign in to ChapterFlow once, then assign them using their exact email.");
  const result = role === "remove"
    ? await supabase.from("project_members").delete().eq("book_id", bookId).eq("user_id", person.id)
    : await supabase.from("project_members").upsert({ book_id: bookId, user_id: person.id, role }, { onConflict: "book_id,user_id" });
  if (result.error) throw new Error(result.error.message);
  revalidatePath("/");
}

export async function createMagazineIssue(formData: FormData) {
  const { supabase } = await getSignedInProfile();
  const bookId = textValue(formData, "book_id");
  const { data: permitted } = await supabase.rpc("can_edit_project", { b: bookId });
  if (!permitted) throw new Error("You cannot manage this magazine.");
  const { data: project } = await supabase.from("books").select("project_type").eq("id", bookId).single();
  if (project?.project_type !== "magazine") throw new Error("Select a magazine project.");
  const title = textValue(formData, "title");
  if (!title) throw new Error("Enter an issue title.");
  const { error } = await supabase.from("magazine_issues").insert({ book_id: bookId, title, submission_deadline: optionalDate(formData, "submission_deadline") });
  if (error) throw new Error(error.message);
  revalidatePath("/");
}

export async function saveProjectAgreement(formData: FormData) {
  const { supabase, user, profile } = await getSignedInProfile();

  if (!["admin", "editor"].includes(String(profile.role))) {
    throw new Error("Only an administrator can edit the author agreement.");
  }
  await requireProjectEditor(supabase, formData);

  const bookId = textValue(formData, "book_id");
  const agreementId = textValue(formData, "agreement_id");
  const payload = {
    book_id: bookId,
    title: textValue(formData, "title") || "Author Contribution and Publication Licence Agreement",
    publisher: textValue(formData, "publisher") || "Embark Education",
    strategic_partner: textValue(formData, "strategic_partner") || "Leading Your International School (LYIS)",
    lead_editor: textValue(formData, "lead_editor") || "Dr Megel R. Barker",
    is_active: textValue(formData, "is_active") !== "inactive",
    created_by: user.id
  };

  if (!bookId) {
    throw new Error("Choose a book project before saving the author agreement.");
  }

  const response = agreementId
    ? await supabase.from("book_agreements").update(payload).eq("id", agreementId)
    : await supabase.from("book_agreements").insert(payload);

  if (response.error) {
    throw new Error(response.error.message);
  }

  revalidatePath("/");
}

export async function acceptAuthorAgreement(formData: FormData) {
  const { supabase, user } = await getSignedInProfile();

  const agreementId = textValue(formData, "agreement_id");
  const bookId = textValue(formData, "book_id");
  const chapterId = textValue(formData, "chapter_id");
  const signatureName = textValue(formData, "signature_name");
  const authorEmail = textValue(formData, "author_email");
  const institution = textValue(formData, "institution");
  const lyisMembership = textValue(formData, "lyis_membership");
  const confirmations = formValues(formData, "confirmations");

  if (!agreementId || !bookId || !chapterId || !signatureName || !authorEmail || confirmations.length < 5) {
    throw new Error("Please complete the agreement confirmations and signature fields before submitting.");
  }

  const { data: chapter, error: chapterError } = await supabase
    .from("chapters")
    .select("id, title, author_id, books:book_id(title)")
    .eq("id", chapterId)
    .eq("book_id", bookId)
    .eq("author_id", user.id)
    .single();

  if (chapterError || !chapter) {
    throw new Error("This agreement could not be matched to your chapter.");
  }

  const { data: agreement, error: agreementError } = await supabase
    .from("book_agreements")
    .select("*")
    .eq("id", agreementId)
    .eq("book_id", bookId)
    .eq("is_active", true)
    .single();

  if (agreementError || !agreement) {
    throw new Error("The active agreement for this project could not be found.");
  }

  const book = Array.isArray(chapter.books) ? chapter.books[0] : chapter.books;
  const agreementSnapshot = {
    agreement_id: agreement.id,
    agreement_title: agreement.title,
    agreement_version: agreement.version,
    book_title: book?.title ?? "Mission Integrity",
    chapter_title: chapter.title,
    publisher: agreement.publisher,
    strategic_partner: agreement.strategic_partner,
    lead_editor: agreement.lead_editor,
    accepted_text_summary: "Author accepted the project Author Contribution and Publication Licence Agreement through ChapterFlow.",
    confirmations
  };

  const { error } = await supabase.from("agreement_acceptances").upsert(
    {
      agreement_id: agreementId,
      book_id: bookId,
      chapter_id: chapterId,
      author_id: user.id,
      signature_name: signatureName,
      author_email: authorEmail,
      institution,
      lyis_membership: lyisMembership,
      confirmations,
      agreement_snapshot: agreementSnapshot,
      accepted_at: new Date().toISOString()
    },
    { onConflict: "agreement_id,chapter_id,author_id" }
  );

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/");
}

export async function submitProposal(formData: FormData) {
  const { supabase, user } = await getSignedInProfile();

  const bookId = textValue(formData, "book_id");
  const title = textValue(formData, "title");
  const abstract = textValue(formData, "abstract");
  const proposalOutline = textValue(formData, "proposal_outline");
  const biography = textValue(formData, "biography");
  const issueId = textValue(formData, "issue_id");
  const { data: projectType } = await supabase.from("books").select("project_type").eq("id", bookId).single();
  if (projectType?.project_type === "magazine") {
    const { data: issue } = await supabase.from("magazine_issues").select("id").eq("id", issueId).eq("book_id", bookId).single();
    if (!issue) throw new Error("Choose an issue belonging to this magazine.");
  }

  if (!bookId || !title || !proposalOutline) {
    throw new Error("Please add a chapter title and story proposal before submitting.");
  }

  const { data: book } = await supabase.from("books").select("proposal_deadline, public_status").eq("id", bookId).maybeSingle();
  const existingQuery = supabase
    .from("chapters")
    .select("id, status, stage, submissions!submissions_chapter_id_fkey(stage,submission_files(id))")
    .eq("book_id", bookId)
    .eq("author_id", user.id);
  const { data: existingChapter, error: existingError } = await (issueId ? existingQuery.eq("issue_id", issueId) : existingQuery.is("issue_id", null)).maybeSingle();
  if (existingError) throw new Error(existingError.message);
  if (!existingChapter && (!book || !callIsOpen(book))) throw new Error("This call is closed to new proposals. Existing authors can continue their drafts and reviews.");
  if(!canEditProposal(existingChapter)) throw new Error("Your proposal is already submitted. It can only be edited if the editor requests proposal revisions. Use Draft upload for your manuscript.");
  if (biography) await supabase.from("profiles").update({ biography }).eq("id", user.id);

  const chapterPayload = {
    issue_id: issueId || null,
    book_id: bookId,
    author_id: user.id,
    title,
    abstract,
    proposal_outline: proposalOutline,
    stage: "proposal",
    status: "pending_review",
    current_deadline: book?.proposal_deadline ?? null
  };

  const chapterResponse = existingChapter
    ? await supabase.from("chapters").update(chapterPayload).eq("id", existingChapter.id).select("id").single()
    : await supabase.from("chapters").insert(chapterPayload).select("id").single();

  if (chapterResponse.error || !chapterResponse.data) {
    throw new Error(chapterResponse.error?.message ?? "The proposal could not be saved.");
  }

  const { error: submissionError } = await supabase.from("submissions").insert({
    chapter_id: chapterResponse.data.id,
    submitted_by: user.id,
    stage: "proposal",
    title,
    abstract,
    proposal_outline: proposalOutline,
    author_biography: biography
  });

  if (submissionError) {
    throw new Error(submissionError.message);
  }

  revalidatePath("/");
}

export async function uploadDraftManuscript(_previous: { success: boolean; error: string; stage: string }, formData: FormData) {
  try {
    const stage = await persistAuthorDraft(formData);
    return { success: true, error: "", stage };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "The draft could not be uploaded.", stage: "" };
  }
}

async function persistAuthorDraft(formData: FormData) {
  const { supabase, user } = await getSignedInProfile();

  const bookId = textValue(formData, "book_id");
  const chapterId = textValue(formData, "chapter_id");
  const responseToFeedback = textValue(formData, "response_to_feedback");
  const { file, fileName } = getDraftFile(formData);

  if (!bookId || !chapterId) {
    throw new Error("ChapterFlow could not identify the chapter for this draft.");
  }

  const { data: chapter, error: chapterError } = await supabase
    .from("chapters")
    .select("id, title, author_id, stage, status, submissions!submissions_chapter_id_fkey(stage, submission_files(id)), peer_review_feedback_packets(status), chapter_production(third_draft_requested_at, editorial_state)")
    .eq("id", chapterId)
    .eq("book_id", bookId)
    .eq("author_id", user.id)
    .single();

  if (chapterError || !chapter) {
    throw new Error("This chapter could not be found for your account.");
  }
  const workflow = draftWorkflow(chapter);
  if (!workflow.canUpload) throw new Error("Draft upload is not open for this chapter. Please contact the editor.");
  const draftStage = textValue(formData, "draft_stage");
  if (draftStage !== workflow.uploadStage) throw new Error("Your draft stage has changed. Refresh the page before uploading.");

  await saveDraftUpload({
    supabase,
    bookId,
    chapterId,
    authorId: user.id,
    chapterTitle: chapter.title,
    responseToFeedback,
    file,
    fileName,
    draftStage
  });

  revalidatePath("/");
  return draftStage;
}

export async function adminUploadDraftManuscript(formData: FormData) {
  const { supabase, profile } = await getSignedInProfile();

  if (!["admin", "editor"].includes(String(profile.role))) {
    throw new Error("Only an administrator can upload a draft for an author.");
  }
  await requireProjectEditor(supabase, formData);

  const bookId = textValue(formData, "book_id");
  const chapterId = textValue(formData, "chapter_id");
  const responseToFeedback = textValue(formData, "response_to_feedback");
  const requestedStage=textValue(formData,"draft_stage");
  const draftStage = requestedStage === "final_materials" ? "final_materials" : requestedStage === "second_draft" ? "second_draft" : "first_draft";
  const { file, fileName } = getDraftFile(formData);

  if (!bookId || !chapterId) {
    throw new Error("ChapterFlow could not identify the chapter for this draft.");
  }

  const { data: chapter, error: chapterError } = await supabase
    .from("chapters")
    .select("id, title, author_id")
    .eq("id", chapterId)
    .eq("book_id", bookId)
    .single();

  if (chapterError || !chapter) {
    throw new Error("This chapter could not be found.");
  }

  await saveDraftUpload({
    supabase,
    bookId,
    chapterId,
    authorId: chapter.author_id,
    chapterTitle: chapter.title,
    responseToFeedback,
    file,
    fileName,
    draftStage
  });

  revalidatePath("/");
}

export async function selectEditorialDraft(formData: FormData) {
  const { supabase } = await getSignedInProfile();
  await requireProjectEditor(supabase, formData);
  const chapterId = textValue(formData, "chapter_id");
  const submissionId = textValue(formData, "submission_id");
  const { data: submission } = await supabase.from("submissions").select("id, stage, submission_files(id)").eq("id", submissionId).eq("chapter_id", chapterId).in("stage", ["second_draft","final_materials"]).single();
  if (!submission?.submission_files?.length) throw new Error("Select an uploaded second draft belonging to this chapter.");
  const { data: saved, error } = await supabase.from("chapters").update({ editorial_submission_id: submissionId, stage: submission.stage, status: "submitted", updated_at: new Date().toISOString() }).eq("id", chapterId).select("editorial_submission_id").single();
  if (error || saved?.editorial_submission_id !== submissionId) throw new Error(error?.message ?? "The editorial draft selection could not be verified.");
  revalidatePath("/");
}

export async function saveChapterProduction(_previous: { success: boolean; error: string }, formData: FormData) {
  try {
    const { supabase, user } = await getSignedInProfile();
    await requireProjectEditor(supabase, formData);
    const chapterId = textValue(formData, "chapter_id");
    const mode = textValue(formData, "mode");
    if (!["save","revision","materials","agreement"].includes(mode)) throw new Error("Choose an editorial action.");
    const { data: chapter } = await supabase.from("chapters").select("id, title, book_id, editorial_submission_id, profiles:author_id(full_name,email), submissions!submissions_chapter_id_fkey(stage,submission_files(id))").eq("id",chapterId).single();
    if (!chapter) throw new Error("The chapter was not found.");
    const state = mode==='revision' ? 'revision_requested' : textValue(formData,"editorial_state");
    const notes = textValue(formData,"editorial_notes");
    if ((mode==='revision' || state==='complete') && !chapter.submissions.some((submission)=>submission.stage==='second_draft' && submission.submission_files.length)) throw new Error("A second draft is needed before this editorial action.");
    if (mode!=='agreement' && state==='complete' && !chapter.editorial_submission_id) throw new Error("Select the working manuscript for editorial review before marking the review complete.");
    const payload={p_chapter_id:chapterId,p_state:state,p_notes:notes,p_revision_sent:false,p_materials_sent:false};
    if (mode!=='agreement') {
      const { error }=await supabase.rpc("record_chapter_production",payload);
      if(error) throw new Error(error.message);
    }
    if (mode!=='save') {
      const author=Array.isArray(chapter.profiles)?chapter.profiles[0]:chapter.profiles;
      if(!author?.email) throw new Error("No author email is recorded.");
      if(mode==='agreement') {
        const { data: agreement }=await supabase.from("book_agreements").select("id").eq("book_id",chapter.book_id).eq("is_active",true).limit(1).maybeSingle();
        if(!agreement) throw new Error("Open the project agreement before sending a signing request.");
      }
      const subject=mode==='revision'?`Further revision requested: ${chapter.title}`:mode==='materials'?`Final author details for ${chapter.title}`:`Please sign your author agreement for ${chapter.title}`;
      const instruction=mode==='revision'?"Please upload a third/final draft addressing the editorial feedback through Draft upload in ChapterFlow. Your earlier drafts will be retained.":mode==='materials'?"Please open Final author details in your ChapterFlow author dashboard and submit your current publication biography and institutional affiliation.":"Please open Agreement in your ChapterFlow author dashboard, read the publication terms and complete the signing confirmations.";
      const body=`Dear ${author.full_name || 'Author'},\n\n${instruction}\n\nChapter: ${chapter.title}\n\n${notes ? `${notes}\n\n` : ''}Sign in: ${getSiteUrl()}\n\nBest wishes,\nThe editorial team`;
      await sendResendEmail({to:author.email,subject,text:body,html:`<p>${escapeHtml(body)}</p>`});
      if(mode!=='agreement') {
        const { error }=await supabase.rpc("record_chapter_production",{...payload,p_revision_sent:mode==='revision',p_materials_sent:mode==='materials'});
        if(error) throw new Error(`Email sent, but milestone recording failed: ${error.message}. Do not resend before checking.`);
      }
      const { error }=await supabase.from("email_logs").insert({chapter_id:chapterId,recipient_email:author.email,subject,body,status:'sent',sent_by:user.id,sent_at:new Date().toISOString(),email_kind:mode==='agreement'?'agreement_request':mode==='revision'?'third_draft_request':'final_materials_request'});
      if(error) throw new Error(`Email sent, but the send log could not be saved: ${error.message}. Do not resend before checking.`);
    }
    revalidatePath("/");
    return {success:true,error:""};
  } catch(error) { return {success:false,error:error instanceof Error?error.message:"The milestone could not be saved."}; }
}

export async function submitFinalAuthorMaterials(_previous: {success:boolean;error:string},formData:FormData) {
  try {
    const {supabase}=await getSignedInProfile();
    const {error}=await supabase.rpc("submit_final_author_materials",{p_chapter_id:textValue(formData,"chapter_id"),p_biography:textValue(formData,"biography"),p_affiliation:textValue(formData,"affiliation")});
    if(error) throw new Error(error.message);
    revalidatePath("/"); return {success:true,error:""};
  } catch(error) { return {success:false,error:error instanceof Error?error.message:"Your details could not be saved."}; }
}

export async function uploadAnonymisedReviewCopy(formData: FormData) {
  const { supabase, user, profile } = await getSignedInProfile();

  if (!["admin", "editor"].includes(String(profile.role))) {
    throw new Error("Only an administrator can upload an anonymised review copy.");
  }
  await requireProjectEditor(supabase, formData);

  const bookId = textValue(formData, "book_id");
  const chapterId = textValue(formData, "chapter_id");
  const notes = textValue(formData, "notes");
  const { file, fileName } = getDraftFile(formData);

  if (!bookId || !chapterId) {
    throw new Error("ChapterFlow could not identify the chapter for this review copy.");
  }

  const { data: chapter, error: chapterError } = await supabase
    .from("chapters")
    .select("id")
    .eq("id", chapterId)
    .eq("book_id", bookId)
    .single();

  if (chapterError || !chapter) {
    throw new Error("This chapter could not be found.");
  }

  const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, "-");
  const storagePath = `${bookId}/${chapterId}/peer-review/${Date.now()}-${safeFileName}`;
  const { error: uploadError } = await supabase.storage
    .from("chapter-drafts")
    .upload(storagePath, file, {
      contentType: file.type || "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      upsert: false
    });

  if (uploadError) {
    throw new Error(uploadError.message);
  }

  const { error: fileError } = await supabase.from("peer_review_files").insert({
    book_id: bookId,
    chapter_id: chapterId,
    uploaded_by: user.id,
    storage_path: storagePath,
    file_name: fileName,
    content_type: file.type || null,
    byte_size: file.size,
    status: "approved",
    notes
  });

  if (fileError) {
    throw new Error(fileError.message);
  }

  revalidatePath("/");
}

export async function reviewProposal(formData: FormData) {
  const { supabase, user, profile } = await getSignedInProfile();
  const role = String(profile.role);

  if (!["admin", "editor"].includes(role)) {
    throw new Error("Only administrators can review proposals and send decisions.");
  }
  await requireProjectEditor(supabase, formData);

  const chapterId = textValue(formData, "chapter_id");
  const bookId = textValue(formData, "book_id");
  const decision = textValue(formData, "decision") as ReviewDecision;
  const feedback = textValue(formData, "feedback");
  const emailTemplateName = textValue(formData, "email_template_name");
  const emailSubject = textValue(formData, "email_subject");
  const emailTemplateBody = textValue(formData, "email_template_body");
  const shouldNotify = textValue(formData, "_action") === "notify";

  if (!chapterId || !bookId || !["approved", "revision_requested", "rejected"].includes(decision)) {
    throw new Error("Choose a valid review decision.");
  }
  const {data: proposalChapter,error:proposalError}=await supabase.from("chapters").select("id, submissions!submissions_chapter_id_fkey(stage,submission_files(id))").eq("id",chapterId).eq("book_id",bookId).single();
  if(proposalError || !proposalChapter) throw new Error("The chapter could not be found in this project.");
  if(proposalChapter.submissions.some(submission=>submission.stage.includes('draft') && submission.submission_files.length)) throw new Error("This chapter already has an uploaded manuscript. Use Chapter tracking to manage it; proposal approval cannot overwrite its draft status.");

  const { data: book } = await supabase
    .from("books")
    .select("title, first_draft_deadline, proposal_deadline")
    .eq("id", bookId)
    .single();
  const nextStage = decision === "approved" ? "first_draft" : decision === "revision_requested" ? "proposal_revision" : "proposal";
  const nextDeadline = decision === "approved" ? book?.first_draft_deadline ?? null : book?.proposal_deadline ?? null;
  const combinedFeedback = [
    emailTemplateBody || "",
    feedback ? `Additional feedback:\n${feedback}` : ""
  ]
    .filter(Boolean)
    .join("\n\n");

  const { error: updateError } = await supabase
    .from("chapters")
    .update({
      status: decision,
      stage: nextStage,
      current_deadline: nextDeadline
    })
    .eq("id", chapterId);

  if (updateError) {
    throw new Error(updateError.message);
  }

  const { error: reviewError } = await supabase.from("reviews").insert({
    chapter_id: chapterId,
    reviewer_id: user.id,
    decision,
    feedback: combinedFeedback || feedback
  });

  if (reviewError) {
    throw new Error(reviewError.message);
  }

  if (shouldNotify) {
    const { data: chapter, error: chapterError } = await supabase
      .from("chapters")
      .select("title, profiles:author_id(full_name, email)")
      .eq("id", chapterId)
      .single();

    if (chapterError || !chapter) {
      throw new Error(chapterError?.message ?? "Could not find the author email for this proposal.");
    }

    const author = Array.isArray(chapter.profiles) ? chapter.profiles[0] : chapter.profiles;
    const recipientEmail = author?.email;

    if (!recipientEmail) {
      throw new Error("This author does not have an email address on their profile.");
    }

    const authorName = author?.full_name || "there";
    const decisionLabel = displayDecision(decision);
    const placeholders = {
      author_name: authorName,
      book_title: book?.title ?? "the edited book project",
      chapter_title: chapter.title,
      next_deadline: formatDate(nextDeadline)
    };
    const message = applyEmailPlaceholders(combinedFeedback || feedback || "No additional feedback was added.", placeholders);
    const subject = applyEmailPlaceholders(emailSubject || `Update on your ChapterFlow proposal: ${chapter.title}`, placeholders);
    const chapterFlowUrl = getSiteUrl();
    const body = [
      `Hello ${authorName},`,
      "",
      `There is an update on your chapter proposal for ${book?.title ?? "the edited book project"}.`,
      "",
      `Chapter proposal: ${chapter.title}`,
      `Decision: ${decisionLabel}`,
      `Next deadline: ${formatDate(nextDeadline)}`,
      "",
      message,
      "",
      `You can sign in to ChapterFlow here: ${chapterFlowUrl}`,
      "",
      "Best wishes,",
      "The ChapterFlow editorial team"
    ].join("\n");

    const html = `
      <p>Hello ${escapeHtml(authorName)},</p>
      <p>There is an update on your chapter proposal for <strong>${escapeHtml(book?.title ?? "the edited book project")}</strong>.</p>
      <p><strong>Chapter proposal:</strong> ${escapeHtml(chapter.title)}<br />
      <strong>Decision:</strong> ${escapeHtml(decisionLabel)}<br />
      <strong>Next deadline:</strong> ${formatDate(nextDeadline)}</p>
      <p>${escapeHtml(message)}</p>
      <p><a href="${chapterFlowUrl}">Sign in to ChapterFlow</a></p>
      <p>Best wishes,<br />The ChapterFlow editorial team</p>
    `;

    try {
      await sendResendEmail({
        to: recipientEmail,
        subject,
        text: body,
        html
      });

      await supabase.from("email_logs").insert({
        chapter_id: chapterId,
        recipient_email: recipientEmail,
        subject,
        body,
        status: "sent",
        sent_by: user.id,
        sent_at: new Date().toISOString()
      });
    } catch (error) {
      await supabase.from("email_logs").insert({
        chapter_id: chapterId,
        recipient_email: recipientEmail,
        subject,
        body,
        status: "failed",
        sent_by: user.id
      });

      throw error;
    }
  }

  revalidatePath("/");
}

export async function sendBulkAuthorEmail(formData: FormData) {
  const { supabase, user, profile } = await getSignedInProfile();

  if (!["admin", "editor"].includes(String(profile.role))) {
    throw new Error("Only an administrator can send bulk author emails.");
  }
  await requireProjectEditor(supabase, formData);

  const bookId = textValue(formData, "book_id");
  const audience = textValue(formData, "audience") || "current_authors";
  const emailTemplateName = textValue(formData, "email_template_name");
  const emailSubject = textValue(formData, "email_subject");
  const emailTemplateBody = textValue(formData, "email_template_body");
  const additionalMessage = textValue(formData, "additional_message");

  if (!bookId || !emailSubject || !emailTemplateBody) {
    throw new Error("Choose a template before sending to authors.");
  }

  const { data: book, error: bookError } = await supabase
    .from("books")
    .select("title")
    .eq("id", bookId)
    .single();

  if (bookError || !book) {
    throw new Error(bookError?.message ?? "This book project could not be found.");
  }

  const { data: chapters, error: chaptersError } = await supabase
    .from("chapters")
    .select("id, title, status, stage, current_deadline, profiles:author_id(full_name, email), submissions!submissions_chapter_id_fkey(stage, submission_files(id))")
    .eq("book_id", bookId)
    .order("created_at", { ascending: true });

  if (chaptersError) {
    throw new Error(chaptersError.message);
  }

  const recipients = (chapters ?? [])
    .filter((chapter) => {
      if (audience === "second_drafts") return chapter.status !== "rejected" && hasSubmittedSecondDraft(chapter);
      if (audience === "awaiting_first_draft" || ["One week to go - first draft not submitted", "First draft overdue - one-week extension", "First draft reminder - November 15 deadline"].includes(emailTemplateName)) {
        const hasDraft = (chapter.submissions ?? []).some((submission) => submission.stage.includes("draft") && (submission.submission_files ?? []).length > 0);
        return chapter.status === "approved" && chapter.stage === "first_draft" && !hasDraft;
      }
      if (audience === "first_drafts") return chapter.stage === "first_draft" || chapter.status === "submitted";
      if (audience === "all_proposals") return chapter.status !== "rejected";
      return chapter.status === "approved" || chapter.status === "submitted" || chapter.status === "complete" || !String(chapter.stage).includes("proposal");
    })
    .map((chapter) => {
      const author = Array.isArray(chapter.profiles) ? chapter.profiles[0] : chapter.profiles;
      return {
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        nextDeadline: chapter.current_deadline,
        authorName: author?.full_name || "there",
        email: author?.email || ""
      };
    })
    .filter((recipient, index, allRecipients) =>
      recipient.email && allRecipients.findIndex((match) => match.email.toLowerCase() === recipient.email.toLowerCase()) === index
    );

  if (!recipients.length) {
    throw new Error("No matching authors with email addresses were found for this audience.");
  }

  const chapterFlowUrl = getSiteUrl();
  const failedEmails: string[] = [];

  for (const recipient of recipients) {
    const placeholders = {
      author_name: recipient.authorName,
      book_title: book.title,
      chapter_title: recipient.chapterTitle,
      next_deadline: formatDate(recipient.nextDeadline)
    };
    const subject = applyEmailPlaceholders(emailSubject, placeholders);
    const message = applyEmailPlaceholders(
      [emailTemplateBody, additionalMessage].filter(Boolean).join("\n\n"),
      placeholders
    );
    const body = [
      /^(Dear|Hello|Hi)\s/i.test(message) ? "" : `Dear ${recipient.authorName},`,
      "",
      message,
      "",
      `You can sign in to ChapterFlow here: ${chapterFlowUrl}`,
      "",
      "Best wishes,",
      "The ChapterFlow editorial team"
    ].join("\n");
    const html = `
      ${/^(Dear|Hello|Hi)\s/i.test(message) ? "" : `<p>Dear ${escapeHtml(recipient.authorName)},</p>`}
      <p>${escapeHtml(message)}</p>
      <p><a href="${chapterFlowUrl}">Sign in to ChapterFlow</a></p>
      <p>Best wishes,<br />The ChapterFlow editorial team</p>
    `;

    try {
      await sendResendEmail({
        to: recipient.email,
        subject,
        text: body,
        html
      });

      await supabase.from("email_logs").insert({
        chapter_id: recipient.chapterId,
        recipient_email: recipient.email,
        subject,
        body,
        status: "sent",
        sent_by: user.id,
        sent_at: new Date().toISOString()
      });
    } catch {
      failedEmails.push(recipient.email);
      await supabase.from("email_logs").insert({
        chapter_id: recipient.chapterId,
        recipient_email: recipient.email,
        subject,
        body,
        status: "failed",
        sent_by: user.id
      });
    }
  }

  if (failedEmails.length) {
    throw new Error(`Some emails could not be sent: ${failedEmails.join(", ")}`);
  }

  revalidatePath("/");
}

export async function savePeerReviewSettings(
  _previous: { success: boolean; error: string; isOpen: boolean | null },
  formData: FormData
) {
  try {
    const isOpen = await persistPeerReviewSettings(formData);
    return { success: true, error: "", isOpen };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "The peer review settings could not be saved.", isOpen: null };
  }
}

async function persistPeerReviewSettings(formData: FormData) {
  const { supabase, user, profile } = await getSignedInProfile();

  if (!["admin", "editor"].includes(String(profile.role))) {
    throw new Error("Only an administrator can open or edit peer review.");
  }
  await requireProjectEditor(supabase, formData);

  const bookId = textValue(formData, "book_id");
  const isOpen = textValue(formData, "is_open") === "open";
  const requiredReviewCount = Math.min(3, Math.max(2, Number(textValue(formData, "required_review_count")) || 2));
  const reviewDeadline = optionalDate(formData, "review_deadline");
  const instructions = textValue(formData, "instructions");

  if (!bookId) {
    throw new Error("Choose a book project before editing peer review.");
  }

  const { data: saved, error } = await supabase.from("peer_review_settings").upsert(
    {
      book_id: bookId,
      is_open: isOpen,
      required_review_count: requiredReviewCount,
      review_deadline: reviewDeadline,
      instructions,
      opened_by: isOpen ? user.id : null,
      opened_at: isOpen ? new Date().toISOString() : null,
      updated_at: new Date().toISOString()
    },
    { onConflict: "book_id" }
  ).select("book_id, is_open").single();

  if (error) {
    throw new Error(`Could not save peer review settings: ${error.message}`);
  }

  if (!saved || saved.book_id !== bookId || saved.is_open !== isOpen) {
    throw new Error("The database did not confirm the requested peer review status. Please check the project permissions.");
  }

  const { data: verified, error: verifyError } = await supabase.from("peer_review_settings").select("is_open").eq("book_id", bookId).single();
  if (verifyError || verified?.is_open !== isOpen) {
    throw new Error(`Settings were written but could not be verified: ${verifyError?.message ?? "the stored status differs from your selection"}`);
  }

  revalidatePath("/");
  return verified.is_open;
}

export async function createPeerReviewBatch(_previous: { success: boolean; error: string; batchId: string }, formData: FormData) {
  try {
    const { supabase } = await getSignedInProfile();
    await requireProjectEditor(supabase, formData);
    const pairMode=textValue(formData,"batch_mode")==='editor_pair';
    const batchPayload={
      p_book_id: textValue(formData, "book_id"),
      p_name: textValue(formData, "batch_name"),
      p_chapter_ids: formValues(formData, "chapter_ids"),
      p_deadline: optionalDate(formData, "batch_deadline")
    };
    const { data, error } = pairMode
      ? await supabase.rpc("create_editor_pair_batch",batchPayload)
      : await supabase.rpc("create_peer_review_batch",{...batchPayload,p_count:Number(textValue(formData,"batch_review_count"))});
    if (error || !data) throw new Error(error?.message ?? "The batch could not be created.");
    revalidatePath("/");
    return { success: true, error: "", batchId: String(data) };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "The batch could not be created.", batchId: "" };
  }
}

export async function sendPeerReviewBatchEmails(_previous: { success: boolean; error: string }, formData: FormData) {
  try {
    await generatePeerReviewAssignments(formData);
    return { success: true, error: "" };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "The invitations could not be sent." };
  }
}

export async function assignAdditionalReviewer(_previous:{success:boolean;error:string;assignmentId:string},formData:FormData) {
  try {
    const {supabase}=await getSignedInProfile();
    await requireProjectEditor(supabase,formData);
    const {data,error}=await supabase.rpc('assign_additional_reviewer',{p_book_id:textValue(formData,'book_id'),p_chapter_id:textValue(formData,'chapter_id'),p_email:textValue(formData,'reviewer_email'),p_deadline:optionalDate(formData,'review_deadline')});
    if(error || !data) throw new Error(error?.message ?? 'The assignment could not be created.');
    revalidatePath('/');return {success:true,error:'',assignmentId:String(data)};
  } catch(error) { return {success:false,error:error instanceof Error?error.message:'Assignment failed.',assignmentId:''}; }
}

export async function sendSingleReviewerInvitation(_previous:{success:boolean;error:string},formData:FormData) {
  try {
    const {supabase,user}=await getSignedInProfile();
    const {data:assignment}=await supabase.from('peer_review_assignments').select('id,book_id,chapter_id,review_deadline,notified_at,reviewer:reviewer_id(full_name,email),chapter:chapter_id(title),batch:batch_id(review_deadline)').eq('id',textValue(formData,'assignment_id')).single();
    if(!assignment) throw new Error('The assignment could not be found.');
    const {data:allowed}=await supabase.rpc('can_edit_project',{b:assignment.book_id});
    if(!allowed) throw new Error('Only this project editor can send the invitation.');
    const {data:settings}=await supabase.from('peer_review_settings').select('is_open,instructions').eq('book_id',assignment.book_id).single();
    if(!settings?.is_open) throw new Error('Open peer review in Settings before sending invitations.');
    if(assignment.notified_at) return {success:true,error:''};
    const reviewer=Array.isArray(assignment.reviewer)?assignment.reviewer[0]:assignment.reviewer;
    const chapter=Array.isArray(assignment.chapter)?assignment.chapter[0]:assignment.chapter;
    const batch=Array.isArray(assignment.batch)?assignment.batch[0]:assignment.batch;
    if(!reviewer?.email) throw new Error('This reviewer has no email address.');
    const subject=`Your chapter review assignment: ${chapter?.title ?? 'Assigned chapter'}`;
    const body=`Dear ${reviewer.full_name || 'Reviewer'},\n\nThank you for agreeing to review \"${chapter?.title ?? 'this chapter'}\". Please complete your review by ${formatDate(assignment.review_deadline ?? batch?.review_deadline)}.\n\nSign in with this email address and open Author → Peer review. Your approved anonymised chapter copy and guided review form are available there. You can save progress and return before submitting.\n\n${settings.instructions || 'Please offer constructive feedback on structure, clarity, practical value and anonymity.'}\n\n${getSiteUrl()}\n\nBest wishes,\nThe editorial team`;
    await sendResendEmail({to:reviewer.email,subject,text:body,html:`<p>${escapeHtml(body)}</p>`});
    const {data:saved,error}=await supabase.from('peer_review_assignments').update({notified_at:new Date().toISOString()}).eq('id',assignment.id).select('id').single();
    if(error || !saved) throw new Error('Invitation sent, but the delivery record could not be saved. Check before resending.');
    await supabase.from('email_logs').insert({chapter_id:assignment.chapter_id,recipient_email:reviewer.email,subject,body,status:'sent',sent_by:user.id,sent_at:new Date().toISOString()});
    revalidatePath('/');return {success:true,error:''};
  } catch(error) { return {success:false,error:error instanceof Error?error.message:'The invitation could not be sent.'}; }
}

export async function generatePeerReviewAssignments(formData: FormData) {
  const { supabase, user, profile } = await getSignedInProfile();

  if (!["admin", "editor"].includes(String(profile.role))) {
    throw new Error("Only an administrator can create peer review assignments.");
  }
  await requireProjectEditor(supabase, formData);

  const bookId = textValue(formData, "book_id");
  const shouldNotify = textValue(formData, "_action") === "notify";

  if (!bookId) {
    throw new Error("Choose a book project before creating peer review assignments.");
  }

  const { data: book } = await supabase
    .from("books")
    .select("title")
    .eq("id", bookId)
    .single();
  const { data: settings } = await supabase
    .from("peer_review_settings")
    .select("is_open, required_review_count, review_deadline, instructions")
    .eq("book_id", bookId)
    .maybeSingle();
  const { data: chapters, error: chapterError } = await supabase
    .from("chapters")
    .select("id, title, author_id, stage, status, profiles:author_id(full_name, email), submissions!submissions_chapter_id_fkey(stage, submission_files(id)), peer_review_files(id, status)")
    .eq("book_id", bookId)
    .order("created_at", { ascending: true });

  if (chapterError) {
    throw new Error(chapterError.message);
  }

  const batchId = textValue(formData, "batch_id");
  const { data: batch, error: batchError } = await supabase.from("peer_review_batches").select("id, name, review_deadline").eq("id", batchId).eq("book_id", bookId).single();
  if (batchError || !batch) throw new Error("Select an existing review batch before sending invitations.");
  const { data: batchAssignments, error: batchAssignmentsError } = await supabase.from("peer_review_assignments").select("chapter_id").eq("book_id", bookId).eq("batch_id", batchId);
  if (batchAssignmentsError) throw new Error(batchAssignmentsError.message);
  const eligibleChapters = (chapters ?? []).filter((chapter) => (batchAssignments ?? []).some((assignment) => assignment.chapter_id === chapter.id));
  if (!eligibleChapters.length) throw new Error("This batch has no assignments.");
  if (shouldNotify && !settings?.is_open) throw new Error("Open peer review in Settings before emailing reviewers.");

  if (shouldNotify) {
    const siteUrl = getSiteUrl();
    const assignmentsByReviewer = new Map<string, { email: string; name: string; chapters: string[] }>();

    const { data: unsent, error: unsentError } = await supabase.from("peer_review_assignments").select("id, chapter_id, reviewer_id, review_deadline, reviewer:reviewer_id(full_name,email), chapter:chapter_id(title)").eq("book_id", bookId).eq("batch_id", batchId).is("notified_at", null).neq("status", "completed");
    if (unsentError) throw new Error(unsentError.message);
    for (const assignment of unsent ?? []) {
      const person=Array.isArray(assignment.reviewer)?assignment.reviewer[0]:assignment.reviewer;
      const assignedChapter=Array.isArray(assignment.chapter)?assignment.chapter[0]:assignment.chapter;
      if (!person?.email) throw new Error("An assigned reviewer has no profile email. Check the batch team before sending invitations.");
      const current: {email:string;name:string;chapters:string[]}=assignmentsByReviewer.get(assignment.reviewer_id) ?? {email:person.email,name:person.full_name || "there",chapters:[]};
      current.chapters.push(`${assignedChapter?.title || "Assigned chapter"} (due ${formatDate(assignment.review_deadline ?? batch.review_deadline)})`);
      assignmentsByReviewer.set(assignment.reviewer_id,current);
    }

    for (const [reviewerId, reviewer] of assignmentsByReviewer.entries()) {
      const subject = "Your blind peer review assignments are ready";
      const chapterList = reviewer.chapters.map((title, index) => `${index + 1}. ${title}`).join("\n");
      const body = [
        `Hello ${reviewer.name},`,
        "",
        `The blind peer review stage for ${book?.title ?? "the edited book project"} is now open.`,
        "",
        `You have ${reviewer.chapters.length} new or previously unnotified chapter${reviewer.chapters.length === 1 ? "" : "s"} to review:`,
        chapterList,
        "",
        "Please complete each review by the deadline listed with its chapter.",
        "",
        "The review process is guided in ChapterFlow. You will be asked to comment on structure, alignment with Mission Integrity, clarity of the story, practical value for school leaders, use of evidence, and recommended improvements.",
        "",
        settings?.instructions ? `Additional guidance:\n${settings.instructions}\n` : "",
        `Sign in to ChapterFlow here: ${siteUrl}`,
        "",
        "Best wishes,",
        "The ChapterFlow editorial team"
      ].filter(Boolean).join("\n");
      const html = `
        <p>Hello ${escapeHtml(reviewer.name)},</p>
        <p>The blind peer review stage for <strong>${escapeHtml(book?.title ?? "the edited book project")}</strong> is now open.</p>
        <p>You have ${reviewer.chapters.length} new or previously unnotified chapter${reviewer.chapters.length === 1 ? "" : "s"} to review:</p>
        <ol>${reviewer.chapters.map((title) => `<li>${escapeHtml(title)}</li>`).join("")}</ol>
        <p>Please complete each review by the deadline listed with its chapter.</p>
        <p>The review process is guided in ChapterFlow. You will be asked to comment on structure, alignment with Mission Integrity, clarity of the story, practical value for school leaders, use of evidence, and recommended improvements.</p>
        ${settings?.instructions ? `<p><strong>Additional guidance:</strong><br />${escapeHtml(settings.instructions)}</p>` : ""}
        <p><a href="${siteUrl}">Sign in to ChapterFlow</a></p>
        <p>Best wishes,<br />The ChapterFlow editorial team</p>
      `;

      await sendResendEmail({ to: reviewer.email, subject, text: body, html });
      const ids=(unsent ?? []).filter(assignment=>assignment.reviewer_id===reviewerId).map(assignment=>assignment.id);
      if(ids.length) {
        const {error:notificationError}=await supabase.from("peer_review_assignments").update({notified_at:new Date().toISOString()}).in("id",ids);
        if(notificationError) throw new Error("The invitation was sent but its delivery record could not be saved. Check before sending again.");
      }
    }
  }

  revalidatePath("/");
}

export async function resetPeerReviewProcess(formData: FormData) {
  const { supabase, profile } = await getSignedInProfile();

  if (!["admin", "editor"].includes(String(profile.role))) {
    throw new Error("Only an administrator can reset peer review assignments.");
  }
  await requireProjectEditor(supabase, formData);

  const bookId = textValue(formData, "book_id");

  if (!bookId) {
    throw new Error("Choose a book project before resetting peer review.");
  }

  const { data: chapters, error: chaptersError } = await supabase
    .from("chapters")
    .select("id")
    .eq("book_id", bookId);

  if (chaptersError) {
    throw new Error(chaptersError.message);
  }

  const chapterIds = (chapters ?? []).map((chapter) => chapter.id);

  if (chapterIds.length) {
    const { error: packetError } = await supabase
      .from("peer_review_feedback_packets")
      .delete()
      .in("chapter_id", chapterIds);

    if (packetError) {
      throw new Error(packetError.message);
    }
  }

  const { error: assignmentError } = await supabase
    .from("peer_review_assignments")
    .delete()
    .eq("book_id", bookId);

  if (assignmentError) {
    throw new Error(assignmentError.message);
  }

  const { error: settingsError } = await supabase
    .from("peer_review_settings")
    .update({
      is_open: false,
      opened_by: null,
      opened_at: null,
      updated_at: new Date().toISOString()
    })
    .eq("book_id", bookId);

  if (settingsError) {
    throw new Error(settingsError.message);
  }

  revalidatePath("/");
}

export async function submitPeerReview(
  _previous: { success: boolean; error: string; warning: string; mode?:string },
  formData: FormData
) {
  try {
    if(textValue(formData,'_action')==='save_progress') {
      await savePeerReviewProgress(formData);
      return {success:true,error:'',warning:'',mode:'draft'};
    }
    const warning = await persistPeerReview(formData);
    return { success: true, error: "", warning, mode:'submitted' };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "The review could not be saved.", warning: "",mode:'' };
  }
}

async function savePeerReviewProgress(formData:FormData) {
  const {supabase,user}=await getSignedInProfile();
  const assignmentId=textValue(formData,'assignment_id');
  const {data:assignment}=await supabase.from('peer_review_assignments').select('id,book_id,chapter_id').eq('id',assignmentId).eq('reviewer_id',user.id).single();
  if(!assignment || assignment.chapter_id!==textValue(formData,'chapter_id')) throw new Error('This review is not assigned to your account.');
  const {data:settings}=await supabase.from('peer_review_settings').select('is_open').eq('book_id',assignment.book_id).single();
  if(!settings?.is_open) throw new Error('Peer review is currently closed. Contact the editor before continuing.');
  const {data:saved,error}=await supabase.from('peer_review_drafts').upsert({assignment_id:assignmentId,reviewer_id:user.id,fields:reviewProgressFields(formData),updated_at:new Date().toISOString()},{onConflict:'assignment_id'}).select('assignment_id').single();
  if(error || !saved) throw new Error(`Progress could not be saved: ${error?.message ?? 'save not confirmed'}`);
  revalidatePath('/');
}

async function persistPeerReview(formData: FormData) {
  const { supabase, user } = await getSignedInProfile();

  const assignmentId = textValue(formData, "assignment_id");
  const chapterId = textValue(formData, "chapter_id");
  const structureItems = formValues(formData, "structure_items");
  const structureRating = textValue(formData, "structure_rating");
  const structureFeedback = textValue(formData, "structure_feedback");
  const missionAlignmentRating = textValue(formData, "mission_alignment_rating");
  const missionAlignmentFeedback = textValue(formData, "mission_alignment_feedback");
  const flowRating = textValue(formData, "flow_rating");
  const flowFeedback = textValue(formData, "flow_feedback");
  const storyRating = textValue(formData, "story_rating");
  const storyFeedback = textValue(formData, "story_feedback");
  const writingRating = textValue(formData, "writing_rating");
  const writingFeedback = textValue(formData, "writing_feedback");
  const anonymityRating = textValue(formData, "anonymity_rating");
  const anonymityFeedback = textValue(formData, "anonymity_feedback");
  const recommendations = textValue(formData, "recommendations");
  const overallRecommendation = textValue(formData, "overall_recommendation");

  const requiredTextFields = [structureFeedback, missionAlignmentFeedback, flowFeedback, storyFeedback, writingFeedback, anonymityFeedback, recommendations];
  const hasThinFeedback = requiredTextFields.some((value) => value.length < 120);

  if (!assignmentId || !chapterId || !structureItems.length || !structureRating || !missionAlignmentRating || !flowRating || !storyRating || !writingRating || !anonymityRating || !overallRecommendation || hasThinFeedback) {
    throw new Error("Please complete the required peer review fields before submitting.");
  }

  const { data: assignment, error: assignmentError } = await supabase
    .from("peer_review_assignments")
    .select("id, reviewer_id, chapter_id")
    .eq("id", assignmentId)
    .eq("reviewer_id", user.id)
    .single();

  if (assignmentError || !assignment || assignment.chapter_id !== chapterId) {
    throw new Error("This peer review assignment could not be found for your account.");
  }

  const { data: savedReview, error: reviewError } = await supabase.from("peer_reviews").upsert(
    {
      assignment_id: assignmentId,
      chapter_id: chapterId,
      reviewer_id: user.id,
      structure_items: structureItems,
      structure_rating: structureRating,
      structure_feedback: structureFeedback,
      mission_alignment_rating: missionAlignmentRating,
      mission_alignment_feedback: missionAlignmentFeedback,
      flow_rating: flowRating,
      flow_feedback: flowFeedback,
      story_rating: storyRating,
      story_feedback: storyFeedback,
      writing_rating: writingRating,
      writing_feedback: writingFeedback,
      anonymity_rating: anonymityRating,
      anonymity_feedback: anonymityFeedback,
      recommendations,
      overall_recommendation: overallRecommendation,
      updated_at: new Date().toISOString()
    },
    { onConflict: "assignment_id" }
  ).select("id").single();

  if (reviewError || !savedReview) {
    throw new Error(`Your review could not be saved: ${reviewError?.message ?? "the database did not confirm the save"}`);
  }
  await supabase.from('peer_review_drafts').delete().eq('assignment_id',assignmentId).eq('reviewer_id',user.id);

  const { data: completed } = await supabase.from("peer_review_assignments").select("status").eq("id", assignmentId).single();
  let warning = "";
  if (completed?.status !== "completed") {
    const { data: updated, error: statusError } = await supabase.from("peer_review_assignments").update({ status: "completed" }).eq("id", assignmentId).eq("reviewer_id", user.id).select("id").maybeSingle();
    if (statusError || !updated) warning = "Your review is saved, but the assignment status could not be updated. Please ask the editor to apply the peer-review completion SQL update; you do not need to submit again.";
  }

  revalidatePath("/");
  return warning;
}

export async function sendPeerReviewFeedbackPacket(formData: FormData) {
  const { supabase, user, profile } = await getSignedInProfile();

  if (!["admin", "editor"].includes(String(profile.role))) {
    throw new Error("Only an administrator can send peer review feedback to authors.");
  }
  await requireProjectEditor(supabase, formData);

  const chapterId = textValue(formData, "chapter_id");
  const includedReviewIds = formValues(formData, "included_review_ids");

  if (!chapterId || !includedReviewIds.length) {
    throw new Error("Choose at least one peer review to send.");
  }
  const { data: includedReviews, error: includedError } = await supabase.from("peer_reviews").select("id").eq("chapter_id", chapterId).in("id", includedReviewIds);
  if (includedError || includedReviews?.length !== new Set(includedReviewIds).size) throw new Error("Some selected reviews do not belong to this chapter or are not available.");

  const { data: chapter, error: chapterError } = await supabase
    .from("chapters")
    .select("title, books:book_id(title), profiles:author_id(full_name, email)")
    .eq("id", chapterId)
    .single();

  if (chapterError || !chapter) {
    throw new Error(chapterError?.message ?? "This chapter could not be found.");
  }

  const author = Array.isArray(chapter.profiles) ? chapter.profiles[0] : chapter.profiles;
  const book = Array.isArray(chapter.books) ? chapter.books[0] : chapter.books;

  if (!author?.email) {
    throw new Error("This author does not have an email address.");
  }

  const reviewSections = includedReviewIds.map((reviewId, index) => {
    const content = textValue(formData, `edited_review_${reviewId}`);
    return `Reviewer ${index + 1}\n\n${content}`;
  });
  const subject = `Anonymised peer review feedback for ${chapter.title}`;
  const body = [
    `Hello ${author.full_name || "there"},`,
    "",
    `Please find below anonymised feedback from the peer review process for your chapter, "${chapter.title}".`,
    "",
    "The reviewers are labelled as Reviewer 1, Reviewer 2, and Reviewer 3 where applicable. Please use this feedback to guide the next stage of revision.",
    "",
    ...reviewSections.map((section) => `${section}\n`),
    `You can sign in to ChapterFlow here: ${getSiteUrl()}`,
    "",
    "Best wishes,",
    "The ChapterFlow editorial team"
  ].join("\n");
  const html = `
    <p>Hello ${escapeHtml(author.full_name || "there")},</p>
    <p>Please find below anonymised feedback from the peer review process for your chapter, <strong>${escapeHtml(chapter.title)}</strong>.</p>
    <p>The reviewers are labelled as Reviewer 1, Reviewer 2, and Reviewer 3 where applicable. Please use this feedback to guide the next stage of revision.</p>
    ${reviewSections.map((section) => `<pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(section)}</pre>`).join("")}
    <p><a href="${getSiteUrl()}">Sign in to ChapterFlow</a></p>
    <p>Best wishes,<br />The ChapterFlow editorial team</p>
  `;

  try {
    await sendResendEmail({ to: author.email, subject, text: body, html });
    const { error: packetError } = await supabase.from("peer_review_feedback_packets").insert({
      chapter_id: chapterId,
      sent_by: user.id,
      included_review_ids: includedReviewIds,
      subject,
      body,
      status: "sent",
      sent_at: new Date().toISOString()
    });
    if (packetError) throw new Error(`Feedback email sent, but its tracking record could not be saved: ${packetError.message}. Check before sending again.`);
    await supabase.from("email_logs").insert({
      chapter_id: chapterId,
      recipient_email: author.email,
      subject,
      body,
      status: "sent",
      sent_by: user.id,
      sent_at: new Date().toISOString()
    });
  } catch (error) {
    await supabase.from("peer_review_feedback_packets").insert({
      chapter_id: chapterId,
      sent_by: user.id,
      included_review_ids: includedReviewIds,
      subject,
      body,
      status: "failed"
    });
    throw error;
  }

  revalidatePath("/");
}

export async function sendPeerReviewReminders(formData: FormData) {
  const { supabase, user } = await getSignedInProfile();
  await requireProjectEditor(supabase, formData);

  const bookId = textValue(formData, "book_id");

  if (!bookId) {
    throw new Error("Choose a book project before sending reminders.");
  }

  const batchId = textValue(formData, "batch_id");
  const { data: process, error: processError } = await supabase.from('peer_review_settings').select('is_open').eq('book_id', bookId).single();
  if (processError || !process?.is_open) throw new Error('Open the review process before sending reminders so reviewers can access their work.');
  const { data: settings, error: batchError } = await supabase.from("peer_review_batches").select("review_deadline").eq("id", batchId).eq("book_id", bookId).single();
  if (batchError || !settings) throw new Error("Select a review batch before sending reminders.");
  const { data: book } = await supabase.from("books").select("title").eq("id", bookId).single();
  const { data: assignments, error } = await supabase
    .from("peer_review_assignments")
    .select("id, chapter_id, reviewer_id, status, notified_at, review_deadline, peer_reviews(id), profiles:reviewer_id(full_name, email), chapters:chapter_id(title)")
    .eq("book_id", bookId)
    .eq("batch_id", batchId)
    .not('notified_at', 'is', null)
    .neq("status", "completed");

  if (error) {
    throw new Error(error.message);
  }

  const siteUrl = `${getSiteUrl().replace(/\/$/, '')}/?${new URLSearchParams({ project: bookId, view: 'author' })}`;
  let sent = 0;
  const failures: string[] = [];

  for (const assignment of (assignments ?? []).filter(needsReviewReminder)) {
    const reviewer = Array.isArray(assignment.profiles) ? assignment.profiles[0] : assignment.profiles;
    const chapter = Array.isArray(assignment.chapters) ? assignment.chapters[0] : assignment.chapters;
    if (!reviewer?.email) { failures.push('An assignment has no reviewer email address.'); continue; }

    const subject = "Reminder: your ChapterFlow peer review is due";
    const body = [
      `Hello ${reviewer.full_name || "there"},`,
      "",
      `This is a gentle reminder that your peer review for ${book?.title ?? "the edited book project"} is still outstanding.`,
      "",
      `Assigned chapter: ${chapter?.title ?? "Assigned chapter"}`,
      `Review deadline: ${formatDate(assignment.review_deadline ?? settings?.review_deadline)}`,
      "",
      "Please sign in to ChapterFlow and complete the guided review as soon as you can. Your feedback will help the author strengthen the structure, clarity, practical value, and alignment of their chapter.",
      "",
      "If there is a problem with completing the review, please email the editorial team so we can support the process.",
      "",
      `ChapterFlow: ${siteUrl}`,
      "",
      "Best wishes,",
      "The ChapterFlow editorial team"
    ].join("\n");
    const html = `
      <p>Hello ${escapeHtml(reviewer.full_name || "there")},</p>
      <p>This is a gentle reminder that your peer review for <strong>${escapeHtml(book?.title ?? "the edited book project")}</strong> is still outstanding.</p>
      <p><strong>Assigned chapter:</strong> ${escapeHtml(chapter?.title ?? "Assigned chapter")}<br />
      <strong>Review deadline:</strong> ${formatDate(assignment.review_deadline ?? settings?.review_deadline)}</p>
      <p>Please sign in to ChapterFlow and complete the guided review as soon as you can. Your feedback will help the author strengthen the structure, clarity, practical value, and alignment of their chapter.</p>
      <p>If there is a problem with completing the review, please email the editorial team so we can support the process.</p>
      <p><a href="${siteUrl}">Sign in to ChapterFlow</a></p>
      <p>Best wishes,<br />The ChapterFlow editorial team</p>
    `;

    try { await sendResendEmail({ to: reviewer.email, subject, text: body, html }); }
    catch { failures.push(`Could not send to ${reviewer.email}.`); continue; }
    sent += 1;
    const sentAt = new Date().toISOString();
    const { error: reminderError } = await supabase
      .from("peer_review_assignments")
      .update({ reminder_sent_at: sentAt })
      .eq("id", assignment.id);
    const { error: logError } = await supabase.from('email_logs').insert({chapter_id:assignment.chapter_id,recipient_email:reviewer.email,subject,body,status:'sent',sent_by:user.id,sent_at:sentAt});
    if (reminderError || logError) failures.push(`Email sent to ${reviewer.email}, but its tracking record could not be fully saved. Check before resending.`);
  }

  revalidatePath("/");
  return { sent, error: failures.join(' ') };
}
