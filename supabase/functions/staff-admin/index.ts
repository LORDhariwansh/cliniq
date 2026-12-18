import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  authenticateStaffCaller,
  createServiceClient,
  getCorsHeaders,
  jsonResponse,
} from "../_shared/security.ts";

const VALID_STAFF_ROLES = new Set(["ADMIN", "DOCTOR", "RECEPTIONIST", "PHARMACIST", "ACCOUNTANT"]);
const DOCTOR_ASSIGNABLE_ROLES = new Set(["RECEPTIONIST", "PHARMACIST"]);

async function isClinicRoleAllowed(
  svc: ReturnType<typeof createServiceClient>,
  clinicId: string,
  roleName: string,
): Promise<boolean> {
  if (VALID_STAFF_ROLES.has(roleName)) return true;
  const { data } = await svc
    .from("roles")
    .select("id")
    .eq("clinic_id", clinicId)
    .ilike("name", roleName)
    .eq("is_deleted", false)
    .maybeSingle();
  return Boolean(data?.id);
}

async function authenticateAdminOrVendorCaller(req: Request, svc: ReturnType<typeof createServiceClient>) {
  // Check Clinic Staff first (ADMIN or DOCTOR)
  const staffAttempt = await authenticateStaffCaller(req, svc);
  if (!(staffAttempt instanceof Response)) {
    const isAdmin = staffAttempt.isSuperuser || staffAttempt.roles.includes("ADMIN");
    const isDoctor = staffAttempt.roles.includes("DOCTOR");
    if (!isAdmin && !isDoctor) {
      return jsonResponse({ error: "Forbidden: Reception/Pharmacy staff cannot manage accounts" }, 403, req);
    }
    return {
      kind: "CLINIC" as const,
      clinicId: staffAttempt.clinicId,
      actorUserId: staffAttempt.userId,
      isClinicAdmin: isAdmin,
      isDoctorOnly: isDoctor && !isAdmin,
    };
  }

  // Fallback check: Vendor Super Admin JWT (only if token itself was valid JWT for vendor_users)
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return staffAttempt;
  const token = authHeader.slice(7).trim();
  const { data: userData } = await svc.auth.getUser(token);
  if (!userData?.user) return staffAttempt;

  const { data: vendor } = await svc
    .from("vendor_users")
    .select("id, role, is_active, is_deleted")
    .eq("auth_user_id", userData.user.id)
    .eq("is_deleted", false)
    .maybeSingle();

  if (!vendor || !vendor.is_active) {
    return staffAttempt;
  }

  return {
    kind: "VENDOR" as const,
    clinicId: null as string | null,
    actorUserId: null as string | null,
    vendorId: String(vendor.id),
    isClinicAdmin: true,
    isDoctorOnly: false,
  };
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: getCorsHeaders(req) });
  }

  const svc = createServiceClient();
  const caller = await authenticateAdminOrVendorCaller(req, svc);
  if (caller instanceof Response) return caller;

  // LIST staff accounts scoped strictly to clinic
  if (req.method === "GET") {
    const url = new URL(req.url);
    const targetClinicId =
      caller.kind === "VENDOR" ? url.searchParams.get("clinic_id") ?? "" : caller.clinicId;

    if (!targetClinicId) {
      return jsonResponse({ error: "clinic_id query parameter is required" }, 400, req);
    }

    const { data, error } = await svc
      .from("users")
      .select(
        "id, clinic_id, username, email, full_name, phone, auth_user_id, is_active, is_superuser, last_login_at, user_roles(roles(id, name))",
      )
      .eq("clinic_id", targetClinicId)
      .eq("is_deleted", false)
      .order("full_name");

    if (error) return jsonResponse({ error: error.message }, 500, req);
    return jsonResponse({ staff: data ?? [] }, 200, req);
  }

  // UPDATE role or active status of existing staff member inside clinic
  if (req.method === "PATCH") {
    let body: any = {};
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400, req);
    }

    const userId = String(body?.user_id ?? "");
    if (!userId) return jsonResponse({ error: "user_id is required" }, 400, req);

    const { data: targetUser } = await svc
      .from("users")
      .select("id, clinic_id, is_superuser, user_roles(roles(name))")
      .eq("id", userId)
      .eq("is_deleted", false)
      .maybeSingle();

    if (!targetUser) return jsonResponse({ error: "Staff member not found" }, 404, req);
    if (caller.kind === "CLINIC" && targetUser.clinic_id !== caller.clinicId) {
      return jsonResponse({ error: "Cross-clinic user modification denied" }, 403, req);
    }

    const existingRoles = ((targetUser.user_roles as any[]) ?? []).map((r) =>
      String(r?.roles?.name ?? "").toUpperCase(),
    );

    if (caller.isDoctorOnly) {
      if (targetUser.is_superuser || existingRoles.includes("ADMIN") || existingRoles.includes("DOCTOR")) {
        return jsonResponse({ error: "Doctors may only manage Receptionist and Pharmacist accounts" }, 403, req);
      }
    }

    if (body?.role !== undefined) {
      const nextRole = String(body.role).toUpperCase().trim();
      const roleAllowed = await isClinicRoleAllowed(svc, targetUser.clinic_id, nextRole);
      if (!roleAllowed) {
        return jsonResponse({ error: `Invalid or unregistered staff role: ${nextRole}` }, 400, req);
      }
      if (caller.isDoctorOnly && !DOCTOR_ASSIGNABLE_ROLES.has(nextRole)) {
        return jsonResponse({ error: "Doctors cannot grant ADMIN, DOCTOR, ACCOUNTANT, or custom privileges" }, 403, req);
      }
      let { data: roleRow } = await svc
        .from("roles")
        .select("id")
        .eq("clinic_id", targetUser.clinic_id)
        .eq("name", nextRole)
        .eq("is_deleted", false)
        .maybeSingle();

      if (!roleRow) {
        const { data: createdRole, error: roleErr } = await svc
          .from("roles")
          .insert({ clinic_id: targetUser.clinic_id, name: nextRole, description: `${nextRole} role` })
          .select("id")
          .single();
        if (roleErr || !createdRole) return jsonResponse({ error: roleErr?.message || "Role lookup failed" }, 500, req);
        roleRow = createdRole;
      }

      await svc.from("user_roles").delete().eq("user_id", targetUser.id);
      await svc.from("user_roles").insert({ user_id: targetUser.id, role_id: roleRow.id });
    }

    if (typeof body?.is_active === "boolean") {
      await svc.from("users").update({ is_active: body.is_active }).eq("id", targetUser.id);
    }

    await svc.from("audit_logs").insert({
      clinic_id: targetUser.clinic_id,
      user_id: caller.actorUserId,
      action: "STAFF_UPDATED",
      entity_type: "User",
      entity_id: targetUser.id,
      details: `Updated staff account (${Object.keys(body).join(", ")})`,
    });

    return jsonResponse({ ok: true, user_id: targetUser.id }, 200, req);
  }

  // CREATE new clinic staff user (atomic Auth + users + roles + user_roles)
  if (req.method === "POST") {
    let body: any = {};
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400, req);
    }

    const email = String(body?.email ?? "").trim().toLowerCase();
    const password = String(body?.password ?? "");
    const fullName = String(body?.full_name ?? "").trim();
    const phone = body?.phone ? String(body.phone).trim() : null;
    const roleName = String(body?.role ?? "RECEPTIONIST").trim().toUpperCase();
    const targetClinicId =
      caller.kind === "VENDOR" && body?.clinic_id ? String(body.clinic_id) : caller.clinicId;

    if (!targetClinicId) {
      return jsonResponse({ error: "Target clinic_id is required" }, 400, req);
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ error: "Valid email address is required" }, 400, req);
    }
    if (fullName.length < 2) {
      return jsonResponse({ error: "Full name is required" }, 400, req);
    }
    if (!(await isClinicRoleAllowed(svc, targetClinicId, roleName))) {
      return jsonResponse({ error: `Unsupported role: ${roleName}` }, 400, req);
    }
    // Privilege escalation guard: Doctors can only onboard Receptionists/Pharmacists; superuser cannot be set via API
    if (caller.isDoctorOnly && !DOCTOR_ASSIGNABLE_ROLES.has(roleName)) {
      return jsonResponse(
        { error: "Doctors may only create RECEPTIONIST or PHARMACIST staff accounts" },
        403,
        req,
      );
    }
    let authUid = "";
    const action = String(body?.action ?? "create_staff");

    if (action === "link_existing") {
      // Find existing Supabase Auth user without creating duplicates
      const { data: listData, error: listErr } = await svc.auth.admin.listUsers({
        page: 1,
        perPage: 1000,
      });
      if (listErr) {
        return jsonResponse({ error: listErr.message || "Unable to look up existing Auth users" }, 500, req);
      }
      const matched = (listData?.users ?? []).find(
        (u) => String(u.email ?? "").trim().toLowerCase() === email,
      );
      if (!matched) {
        return jsonResponse({ error: `No existing Supabase Auth account found for ${email}` }, 404, req);
      }
      authUid = matched.id;
    } else {
      if (password.length < 8) {
        return jsonResponse({ error: "Password must be at least 8 characters" }, 400, req);
      }
      const { data: authCreated, error: authCreateErr } = await svc.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, role: roleName, clinic_id: targetClinicId },
      });

      if (authCreateErr || !authCreated?.user) {
        return jsonResponse(
          { error: authCreateErr?.message || "Failed to provision Supabase Auth account" },
          400,
          req,
        );
      }
      authUid = authCreated.user.id;
    }

    // Check if public.users profile already exists for this Auth user
    const { data: existingProf } = await svc
      .from("users")
      .select("id, clinic_id")
      .eq("auth_user_id", authUid)
      .eq("is_deleted", false)
      .maybeSingle();

    if (existingProf) {
      return jsonResponse(
        { error: "This Supabase Auth account is already linked to a clinic staff profile." },
        409,
        req,
      );
    }

    const username = email.split("@")[0].replace(/[^a-z0-9._-]/gi, "_") + "_" + authUid.slice(0, 4);

    const { data: createdProfile, error: profErr } = await svc
      .from("users")
      .insert({
        clinic_id: targetClinicId,
        auth_user_id: authUid,
        username,
        email,
        full_name: fullName,
        phone,
        is_active: true,
        is_superuser: false,
      })
      .select("id, clinic_id, email, full_name, username")
      .single();

    if (profErr || !createdProfile) {
      if (action !== "link_existing") {
        // Roll back newly created Auth user so no orphaned Auth identity exists
        await svc.auth.admin.deleteUser(authUid);
      }
      return jsonResponse({ error: profErr?.message || "Failed to create clinic user profile" }, 500, req);
    }

    let { data: roleRow } = await svc
      .from("roles")
      .select("id")
      .eq("clinic_id", targetClinicId)
      .eq("name", roleName)
      .eq("is_deleted", false)
      .maybeSingle();

    if (!roleRow) {
      const { data: newRole } = await svc
        .from("roles")
        .insert({ clinic_id: targetClinicId, name: roleName, description: `${roleName} role` })
        .select("id")
        .single();
      roleRow = newRole;
    }

    if (roleRow) {
      await svc.from("user_roles").insert({ user_id: createdProfile.id, role_id: roleRow.id });
    }

    if (roleName === "DOCTOR") {
      await svc.from("doctors").insert({
        clinic_id: targetClinicId,
        user_id: createdProfile.id,
        full_name: fullName,
        qualification: String(body?.qualification ?? "MBBS, MD (Dermatology)"),
        specialization: String(body?.specialization ?? "Dermatologist"),
        department: String(body?.department ?? "Dermatology"),
        registration_number: String(body?.registration_number ?? `REG-${authUid.slice(0, 6).toUpperCase()}`),
        email,
        phone,
        consultation_fee: Number(body?.consultation_fee ?? 600),
        appointment_duration: Number(body?.appointment_duration ?? 15),
        is_active: true,
      });
    }

    await svc.from("audit_logs").insert({
      clinic_id: targetClinicId,
      user_id: caller.actorUserId,
      action: "STAFF_CREATED",
      entity_type: "User",
      entity_id: createdProfile.id,
      details: `Provisioned ${roleName} account (${email})`,
    });

    return jsonResponse(
      {
        ok: true,
        user: {
          id: createdProfile.id,
          email: createdProfile.email,
          full_name: createdProfile.full_name,
          role: roleName,
          clinic_id: createdProfile.clinic_id,
        },
      },
      201,
      req,
    );
  }

  return jsonResponse({ error: "Method not allowed" }, 405, req);
});
