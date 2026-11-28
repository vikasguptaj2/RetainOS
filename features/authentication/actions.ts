"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, profiles } from "@/db/schema";
import { getCurrentViewer } from "@/lib/auth/session";
import { resolveSafeAuthRedirectOrigin } from "@/lib/auth/origin";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  sanitizeNextRedirect,
  updatePasswordSchema,
  updateProfileSchema,
} from "@/lib/validation/auth";

export interface AuthActionState {
  error?: string;
  success?: string;
  fieldErrors?: Record<string, string[]>;
}

export async function signInAction(
  _prevState: AuthActionState | undefined,
  formData: FormData
): Promise<AuthActionState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    next: formData.get("next") ?? undefined,
  });

  if (!parsed.success) {
    return {
      error: "Please check your login details.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  try {
    enforceRateLimit({
      key: `auth:login:${parsed.data.email}`,
      maxRequests: 12,
      windowMs: 15 * 60 * 1000,
    });
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Too many login attempts.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error || !data.user) {
    return {
      error:
        error?.message ||
        "Invalid email or password. Verify your credentials and try again.",
    };
  }

  // Determine destination safely from database membership if no explicit `next` was requested
  const requestedNext = parsed.data.next;
  let destination = sanitizeNextRedirect(requestedNext);

  if (!requestedNext) {
    const viewer = await getCurrentViewer();
    if (viewer && viewer.merchantMemberships.length > 0) {
      destination = "/merchant";
    }
  }

  await db.insert(auditLogs).values({
    actorProfileId: data.user.id,
    actorRole: "authenticated",
    action: "auth.sign_in",
    entityType: "profile",
    entityId: data.user.id,
  });

  revalidatePath("/", "layout");
  redirect(destination);
}

export async function signUpAction(
  _prevState: AuthActionState | undefined,
  formData: FormData
): Promise<AuthActionState> {
  const parsed = registerSchema.safeParse({
    fullName: formData.get("fullName"),
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return {
      error: "Please correct the highlighted fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  try {
    enforceRateLimit({
      key: `auth:signup:${parsed.data.email}`,
      maxRequests: 8,
      windowMs: 15 * 60 * 1000,
    });
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Too many registration attempts.",
    };
  }

  const origin = await resolveSafeAuthRedirectOrigin();
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${origin}/auth/callback?next=/account`,
      data: {
        full_name: parsed.data.fullName,
      },
    },
  });

  if (error) {
    return { error: error.message };
  }

  if (data.session && data.user) {
    revalidatePath("/", "layout");
    redirect("/account");
  }

  return {
    success:
      "Account created! Check your email inbox to confirm your address before signing in.",
  };
}

export async function signOutAction(): Promise<void> {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  revalidatePath("/", "layout");
  redirect("/login");
}

export async function requestPasswordResetAction(
  _prevState: AuthActionState | undefined,
  formData: FormData
): Promise<AuthActionState> {
  const parsed = forgotPasswordSchema.safeParse({
    email: formData.get("email"),
  });

  if (!parsed.success) {
    return {
      error: "Enter a valid email address.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  try {
    enforceRateLimit({
      key: `auth:reset:${parsed.data.email}`,
      maxRequests: 5,
      windowMs: 15 * 60 * 1000,
    });
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Rate limit exceeded.",
    };
  }

  const origin = await resolveSafeAuthRedirectOrigin();
  const supabase = await createSupabaseServerClient();
  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${origin}/auth/callback?next=/reset-password`,
  });

  // Always return neutral confirmation to prevent email enumeration
  return {
    success:
      "If an account exists for that email, a password reset link has been dispatched.",
  };
}

export async function updatePasswordAction(
  _prevState: AuthActionState | undefined,
  formData: FormData
): Promise<AuthActionState> {
  const parsed = updatePasswordSchema.safeParse({
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return {
      error: "Password does not meet complexity requirements.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Your reset session has expired. Request a new link." };
  }

  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });

  if (error) {
    return { error: error.message };
  }

  return { success: "Password updated. You can continue to your account." };
}

export async function updateProfileAction(
  _prevState: AuthActionState | undefined,
  formData: FormData
): Promise<AuthActionState> {
  const viewer = await getCurrentViewer();
  if (!viewer) {
    return { error: "Authentication required." };
  }

  const parsed = updateProfileSchema.safeParse({
    fullName: formData.get("fullName"),
    phone: formData.get("phone"),
  });

  if (!parsed.success) {
    return {
      error: "Please review your profile details.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  await db
    .update(profiles)
    .set({
      fullName: parsed.data.fullName,
      phone: parsed.data.phone ? parsed.data.phone : null,
      updatedAt: new Date(),
    })
    .where(eq(profiles.id, viewer.userId));

  revalidatePath("/account");
  return { success: "Profile saved." };
}
