// SHC Portal - Data API helpers (Firestore)
// Depends on: portal/lib/firebase-client.js (window.shcDb, window.shcStorage, window.shcFunctions)
//             portal/lib/auth.js (window.shcAuth)
//
// Client-facing functions filter by clientVisible == true.
// Staff functions query base collections with no visibility filter.
// Firestore Security Rules are the actual security boundary.
//
// Currency: Firestore stores integer cents; api.js converts to dollars for the frontend.

(function () {
  'use strict';

  var db      = window.shcDb;
  var storage = window.shcStorage;
  var fns     = window.shcFunctions;

  var FieldValue = firebase.firestore.FieldValue;

  // ── Formatting ─────────────────────────────────────────────────────────────
  // All callers pass dollars; convert explicitly at the database boundary.
  function formatCurrency(valueDollars) {
    if (valueDollars === null || valueDollars === undefined || valueDollars === '') return ' - ';
    var dollars = Number(valueDollars);
    if (!Number.isFinite(dollars)) return ' - ';
    return new Intl.NumberFormat('en-US', {
      style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0
    }).format(dollars);
  }

  function formatDate(val) {
    if (!val) return ' - ';
    var d;
    if (val && typeof val.toDate === 'function') { d = val.toDate(); }
    else { d = new Date(typeof val === 'string' && val.length === 10 ? val + 'T00:00:00' : val); }
    if (isNaN(d.getTime())) return ' - ';
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  }

  // ── Firestore helpers ──────────────────────────────────────────────────────
  function snapToArr(querySnap) {
    return querySnap.docs.map(function (d) { return { id: d.id, ...d.data() }; });
  }

  function snapToObj(docSnap) {
    if (!docSnap.exists) return null;
    return { id: docSnap.id, ...docSnap.data() };
  }

  // Convert Firestore timestamps to ISO strings recursively (shallow)
  function convertTimestamps(obj) {
    var out = {};
    Object.keys(obj).forEach(function (k) {
      var v = obj[k];
      if (v && typeof v.toDate === 'function') { out[k] = v.toDate().toISOString(); }
      else { out[k] = v; }
    });
    return out;
  }

  // Convert cents fields to dollars in a record
  function centsToDollars(obj, fields) {
    var out = Object.assign({}, obj);
    fields.forEach(function (f) {
      if (out[f] !== null && out[f] !== undefined) out[f] = out[f] / 100;
    });
    return out;
  }

  var COST_FIELDS = ['estimatedCostCents', 'approvedCostCents', 'committedCostCents', 'invoicedCostCents', 'paidCostCents'];
  var BUDGET_COST_FIELDS = ['estimatedTotalCents', 'approvedTotalCents', 'invoicedTotalCents', 'paidTotalCents'];
  var ITEM_COST_FIELDS = ['estimatedCostCents', 'approvedCostCents', 'committedCostCents', 'invoicedCostCents', 'paidCostCents', 'costShareEstimateCents'];

  function normProject(d) {
    var out = convertTimestamps(d);
    // Map cents to dollars under the old snake_case names app.js expects
    out.estimated_cost = d.estimatedCostCents != null ? d.estimatedCostCents / 100 : null;
    out.status         = d.status;
    out.name           = d.name;
    out.description    = d.description;
    out.client_notes   = d.clientNotes;
    out.client_visible = d.clientVisible;
    out.classification = d.classification;
    out.client_review_status = d.clientReviewStatus;
    out.planned_start_date   = d.plannedStartDate ? (typeof d.plannedStartDate.toDate === 'function' ? d.plannedStartDate.toDate().toISOString() : d.plannedStartDate) : null;
    return out;
  }

  function normWork(d) {
    var out = convertTimestamps(d);
    out.work_type = d.workType;
    out.completion_date = d.completionDate ? (typeof d.completionDate.toDate === 'function' ? d.completionDate.toDate().toISOString() : d.completionDate) : null;
    out.final_cost = d.finalCostCents != null ? d.finalCostCents / 100 : null;
    out.acres_or_quantity = d.acresOrQuantity;
    out.scope = d.scope;
    return out;
  }

  function normBudget(d) {
    var out = convertTimestamps(d);
    out.budget_year = d.budgetYear;
    out.name = d.name;
    out.estimated_total = d.estimatedTotalCents != null ? d.estimatedTotalCents / 100 : null;
    out.approved_total  = d.approvedTotalCents  != null ? d.approvedTotalCents  / 100 : null;
    out.invoiced_total  = d.invoicedTotalCents  != null ? d.invoicedTotalCents  / 100 : null;
    out.paid_total      = d.paidTotalCents      != null ? d.paidTotalCents      / 100 : null;
    out.client_visible_notes = d.clientVisibleNotes;
    return out;
  }

  function normBudgetItem(d) {
    var out = convertTimestamps(d);
    out.practice         = d.practice;
    out.classification   = d.classification;
    out.planned_season   = d.plannedSeason;
    out.planned_year     = d.plannedYear;
    out.estimated_cost   = d.estimatedCostCents != null ? d.estimatedCostCents / 100 : null;
    out.paid_cost        = d.paidCostCents      != null ? d.paidCostCents      / 100 : null;
    out.sort_order       = d.sortOrder;
    return out;
  }

  function normDocument(d) {
    var out = convertTimestamps(d);
    out.title = d.title;
    out.document_type = d.documentType;
    out.original_filename = d.originalFilename;
    out.document_status = d.documentStatus;
    out.client_visible = d.clientVisible;
    out.published_at = d.publishedAt ? (typeof d.publishedAt.toDate === 'function' ? d.publishedAt.toDate().toISOString() : d.publishedAt) : null;
    return out;
  }

  function normMessage(d) {
    var out = convertTimestamps(d);
    out.subject     = d.subject;
    out.category    = d.category;
    out.status      = d.status;
    out.created_at  = d.createdAt  ? (typeof d.createdAt.toDate  === 'function' ? d.createdAt.toDate().toISOString()  : d.createdAt)  : null;
    out.updated_at  = d.updatedAt  ? (typeof d.updatedAt.toDate  === 'function' ? d.updatedAt.toDate().toISOString()  : d.updatedAt)  : null;
    return out;
  }

  function normEntry(d) {
    var out = convertTimestamps(d);
    out.body        = d.body;
    out.sender_id   = d.senderId;
    out.created_at  = d.createdAt ? (typeof d.createdAt.toDate === 'function' ? d.createdAt.toDate().toISOString() : d.createdAt) : null;
    return out;
  }

  // ── Firestore serverTimestamp shorthand ────────────────────────────────────
  var now = function () { return FieldValue.serverTimestamp(); };

  // ══════════════════════════════════════════════════════════════════════════════
  // CLIENT-FACING QUERIES
  // ══════════════════════════════════════════════════════════════════════════════

  window.shcApi = {

    formatCurrency: formatCurrency,
    formatDate:     formatDate,

    // Staff-only, read-only client rendering context. Never modify Auth claims,
    // client status, publication flags, or records for a preview.
    createClientPreview: async function (propertyId, includeDrafts) {
      var user = window.shcFirebaseAuth.currentUser;
      if (!user) throw new Error('Sign in as SHC staff to preview the portal.');
      var token = await user.getIdTokenResult(false);
      if (!['super_admin', 'staff_admin', 'field_staff'].includes(token.claims.role)) {
        throw new Error('Staff access required.');
      }
      var propertySnap = await db.collection('properties').doc(propertyId).get();
      if (!propertySnap.exists || propertySnap.data().status !== 'active') throw new Error('No active property found.');
      var property = { id: propertySnap.id, ...propertySnap.data() };
      var clientSnap = await db.collection('clients').doc(property.clientId).get();
      if (!clientSnap.exists) throw new Error('Client not found.');
      var client = clientSnap.data(), original = window.shcApi;
      var clientId = property.clientId;
      var propertyList = await db.collection('properties').where('clientId', '==', clientId).get();
      var properties = snapToArr(propertyList).filter(function (p) { return p.status === 'active'; }).map(convertTimestamps);
      var propertyIds = new Set(properties.map(function (p) { return p.id; }));
      function scopeProperty(id) {
        if (!propertyIds.has(id)) throw new Error('Property outside preview.');
      }
      function readOnly() { return Promise.reject(new Error('Preview is read-only. No changes were made.')); }
      var budgetIds = new Set(), messageIds = new Set(), documentIds = new Set();
      var scoped = {
        formatCurrency: original.formatCurrency,
        formatDate: original.formatDate,
        getMyProperties: async function () { return properties; },
        getPropertyOverview: async function (id) {
          scopeProperty(id); return original.getPropertyOverview(id);
        },
        getMaps: async function (id) {
          scopeProperty(id);
          if (!includeDrafts) return original.getMaps(id);
          var maps = await original.staff.getMapLayers(id);
          return maps.filter(function(m){return m.clientId === clientId && m.active === true && (m.clientVisible === true || m.geometryJson);});
        },
        getProjects: async function (id) {
          scopeProperty(id);
          var visible = await original.getProjects(id);
          if (!includeDrafts) return visible;
          var snap = await db.collection('projects').where('propertyId', '==', id).get();
          var drafts = snapToArr(snap).filter(function (p) {
            return p.clientId === clientId && p.status === 'draft' && p.clientVisible !== true;
          }).map(function (p) {
            // Do not read projectsInternal or use the staff description.
            return normProject({id:p.id, name:p.name, status:'planned', classification:p.classification,
              clientNotes:p.clientNotes || '', description:'', estimatedCostCents:p.estimatedCostCents,
              plannedStartDate:p.plannedStartDate, clientReviewStatus:'not_requested', clientVisible:false});
          });
          return visible.concat(drafts);
        },
        getBudgets: async function (id) {
          scopeProperty(id); var items = await original.getBudgets(id);
          items.forEach(function (b) { budgetIds.add(b.id); }); return items;
        },
        getBudgetItems: async function (id) {
          if (!budgetIds.has(id)) throw new Error('Budget outside preview.');
          return original.getBudgetItems(id);
        },
        getDocuments: async function (id, opts) {
          if (id !== clientId || !opts || !opts.propertyId) throw new Error('Client outside preview.');
          scopeProperty(opts.propertyId);
          var docs = await original.getDocuments(id, opts);
          if (includeDrafts) {
            var all = await original.staff.getDocumentsForProperty(opts.propertyId);
            docs = docs.concat(all.filter(function (d) {
              return d.clientId === clientId && d.documentStatus === 'draft' && !d.clientVisible;
            }));
          }
          docs.forEach(function (d) { documentIds.add(d.id); }); return docs;
        },
        getDocumentUrl: async function (id) {
          if (!documentIds.has(id)) throw new Error('Document outside preview.');
          return original.staff.getAdminDocumentUrl(id);
        },
        getMessages: async function (id) {
          if (id !== clientId) throw new Error('Client outside preview.');
          var msgs = await original.getMessages(id);
          msgs.forEach(function (m) { messageIds.add(m.id); }); return msgs;
        },
        getMessageEntries: async function (id) {
          if (!messageIds.has(id)) throw new Error('Conversation outside preview.');
          return original.getMessageEntries(id);
        },
        submitProjectAction: readOnly, sendMessage: readOnly,
        replyToMessage: readOnly, updateProfile: readOnly, markNotificationRead: readOnly
      };
      ['getPropertySections','getWorkHistory','getWildlifeSurveys','getHarvestRecords'].forEach(function (name) {
        scoped[name] = async function (id) { scopeProperty(id); return original[name](id); };
      });
      var name = client.primaryContactName || client.displayName || '';
      var parts = name.trim().split(/\s+/);
      return {api:scoped,clientId:clientId,clientName:client.displayName || name,
        clientStatus:client.status,properties:properties,propertyId:propertyId,
        profile:{id:'preview-only',first_name:parts.shift() || '',last_name:parts.join(' '),phone:client.phone || '',email:client.email || ''}};
    },

    // ── Properties for the current user ──────────────────────────────────────
getMyProperties: async function () {
  var clientIds = await window.shcAuth.getClientIds();



  if (!clientIds.length) return [];

  var all = [];

      // Firestore "in" supports up to 10 values.
      // Keep the query simple and filter/sort in JavaScript to avoid composite-index problems.
  for (var i = 0; i < clientIds.length; i += 10) {
    var batch = clientIds.slice(i, i + 10);

    var snap = await db.collection('properties')
      .where('clientId', 'in', batch)
      .get();

    all = all.concat(snapToArr(snap));
  }

  all = all
    .filter(function (p) {
      return (p.status || 'active') === 'active';
    })
    .map(convertTimestamps)
    .sort(function (a, b) {
      return String(a.name || '').localeCompare(String(b.name || ''));
    });


  return all;
},
    // ── Portal overview for one property ─────────────────────────────────────
    getPropertyOverview: async function (propertyId) {
      var propDoc = await db.collection('properties').doc(propertyId).get();
      if (!propDoc.exists) throw new Error('Property not found.');
      var p = { id: propDoc.id, ...propDoc.data() };

      var currentYear = new Date().getFullYear();

      // Active projects + awaiting review counts
      var projectsSnap = await db.collection('projects')
        .where('propertyId', '==', propertyId)
        .where('clientVisible', '==', true)
        .get();
      var projectDocs = projectsSnap.docs.map(function (d) { return d.data(); });
      var activeProjects   = projectDocs.filter(function (d) { return d.status === 'active' || d.status === 'scheduled'; }).length;
      var awaitingReview   = projectDocs.filter(function (d) { return d.clientReviewStatus === 'awaiting_review'; }).length;

      // Work completed this year
      var workSnap = await db.collection('workHistory')
        .where('propertyId', '==', propertyId)
        .where('clientVisible', '==', true)
        .get();
      var workThisYear = workSnap.docs.filter(function (d) {
        var dt = d.data().completionDate;
        if (!dt) return false;
        var date = typeof dt.toDate === 'function' ? dt.toDate() : new Date(dt);
        return date.getFullYear() === currentYear;
      }).length;

      // Current budget
      var budgetSnap = await db.collection('budgets')
        .where('propertyId', '==', propertyId)
        .where('clientVisible', '==', true)
        .orderBy('budgetYear', 'desc')
        .limit(1)
        .get();
      var budget = budgetSnap.docs[0] ? budgetSnap.docs[0].data() : null;

      var nextReviewDate = p.nextReviewDate
        ? (typeof p.nextReviewDate.toDate === 'function' ? p.nextReviewDate.toDate().toISOString() : p.nextReviewDate)
        : null;

      return {
        property_id:             propertyId,
        property_name:           p.name,
        acreage:                 p.acreage,
        county:                  p.county,
        state:                   p.state,
        management_progress_pct: p.managementProgressPct || 0,
        active_projects:         activeProjects,
        projects_awaiting_review:awaitingReview,
        work_completed_this_year:workThisYear,
        next_review_date:        nextReviewDate,
        current_year_estimated:  budget && budget.estimatedTotalCents != null ? budget.estimatedTotalCents / 100 : null,
        five_year_estimated:     p.fiveYearEstimatedCents != null ? p.fiveYearEstimatedCents / 100 : null
      };
    },

    // ── Property sections ─────────────────────────────────────────────────────
    getPropertySections: async function (propertyId) {
      var snap = await db.collection('propertySections')
        .where('propertyId', '==', propertyId)
        .orderBy('sortOrder')
        .get();
      return snapToArr(snap).map(function (d) {
        return {
          id: d.id, name: d.name, acres: d.acres, habitatType: d.habitatType, habitat_type: d.habitatType,
          currentCondition: d.currentCondition, desiredCondition: d.desiredCondition,
          managementStage: d.managementStage, progressPercent: d.progressPercent,
          primaryObjectives: d.primaryObjectives, targetSpecies: d.targetSpecies,
          limitingFactors: d.limitingFactors, recommendedNextAction: d.recommendedNextAction,
          clientVisibleNotes: d.clientVisibleNotes,
          // map to snake_case for app.js compatibility
          current_condition: d.currentCondition, desired_condition: d.desiredCondition,
          management_stage: d.managementStage, progress_percent: d.progressPercent,
          primary_objectives: d.primaryObjectives, target_species: d.targetSpecies,
          limiting_factors: d.limitingFactors, recommended_next_action: d.recommendedNextAction,
          client_visible_notes: d.clientVisibleNotes
        };
      });
    },

    // ── Projects ──────────────────────────────────────────────────────────────
    getProjects: async function (propertyId, opts) {
      var q = db.collection('projects')
        .where('propertyId', '==', propertyId)
        .where('clientVisible', '==', true);
      if (opts && opts.status) q = q.where('status', '==', opts.status);
      var snap = await q.get();

      // Sort client-side so this core portal query does not depend on a
      // separately deployed composite Firestore index.
      return snapToArr(snap)
        .map(normProject)
        .sort(function (a, b) {
          var aTime = a.planned_start_date ? new Date(a.planned_start_date).getTime() : 0;
          var bTime = b.planned_start_date ? new Date(b.planned_start_date).getTime() : 0;
          return bTime - aTime;
        });
    },

    // ── Submit a project action (client preliminary approval, defer, etc.) ─────
    submitProjectAction: async function (projectId, actionType, comments) {
      if (!window.shcFirebaseAuth.currentUser) throw new Error('Not authenticated.');
      var validActions = ['preliminary_approval', 'defer', 'request_proposal', 'question'];
      if (!validActions.includes(actionType)) throw new Error('Invalid action type.');
      // One server-side transaction validates the client membership and records
      // both the response and its project status, or neither.
      var submit = fns.httpsCallable('submitProjectAction', { timeout: 20000 });
      return (await submit({ projectId: projectId, actionType: actionType, comments: comments || '' })).data;
    },

    // ── Work history ──────────────────────────────────────────────────────────
    getWorkHistory: async function (propertyId, opts) {
      var q = db.collection('workHistory')
        .where('propertyId', '==', propertyId)
        .where('clientVisible', '==', true);
      if (opts && opts.sectionId) q = q.where('propertySectionId', '==', opts.sectionId);
      q = q.orderBy('completionDate', 'desc');
      var snap = await q.get();
      return snapToArr(snap).map(normWork);
    },

    // ── Wildlife surveys ──────────────────────────────────────────────────────
    getWildlifeSurveys: async function (propertyId) {
      var snap = await db.collection('wildlifeSurveys')
        .where('propertyId', '==', propertyId)
        .where('clientVisible', '==', true)
        .orderBy('surveyDate', 'desc')
        .get();
      return snapToArr(snap).map(function (d) {
        return {
          id: d.id, survey_type: d.surveyType, survey_date: formatDate(d.surveyDate),
          professional_interpretation: d.professionalInterpretation
        };
      });
    },

    // ── Harvest records ───────────────────────────────────────────────────────
    getHarvestRecords: async function (propertyId) {
      var snap = await db.collection('harvestRecords')
        .where('propertyId', '==', propertyId)
        .where('clientVisible', '==', true)
        .orderBy('harvestDate', 'desc')
        .get();
      return snapToArr(snap).map(function (d) {
        return {
          id: d.id, species: d.species, harvest_date: d.harvestDate,
          sex: d.sex, age_class: d.ageClass, weight: d.weight
        };
      });
    },

    // ── Budgets ───────────────────────────────────────────────────────────────
    getBudgets: async function (propertyId) {
      var snap = await db.collection('budgets')
        .where('propertyId', '==', propertyId)
        .where('clientVisible', '==', true)
        .orderBy('budgetYear', 'desc')
        .get();
      return snapToArr(snap).map(normBudget);
    },

    getBudgetItems: async function (budgetId) {
      var snap = await db.collection('budgetItems')
        .where('budgetId', '==', budgetId)
        .orderBy('sortOrder')
        .get();
      return snapToArr(snap).map(normBudgetItem);
    },

    // ── Documents ─────────────────────────────────────────────────────────────
    getDocuments: async function (clientId, opts) {
      var q = db.collection('documents')
        .where('clientId', '==', clientId)
        .where('clientVisible', '==', true)
        .where('documentStatus', '==', 'published');
      if (opts && opts.propertyId) q = q.where('propertyId', '==', opts.propertyId);
      q = q.orderBy('publishedAt', 'desc');
      var snap = await q.get();
      return snapToArr(snap).map(normDocument);
    },

    // Request a signed download URL for a document (via Cloud Function)
    getDocumentUrl: async function (documentId) {
      var docSnap = await db.collection('documents').doc(documentId).get();
      if (!docSnap.exists) throw new Error('Document not found.');
      var storagePath = docSnap.data().storagePath;
      if (!storagePath) throw new Error('Document has no storage path.');

      var getUrl = fns.httpsCallable('getSignedFileUrl', { timeout: 20000 });
      var result = await getUrl({ documentId: documentId, storagePath: storagePath });
      var info = result.data;
      if (info.url) return info.url;
      if (info.mode !== 'chunked' || !Number.isSafeInteger(info.size) || info.size < 1 ||
          info.size > 50 * 1024 * 1024 || info.chunkSize !== 4 * 1024 * 1024 ||
          !/^\d+$/.test(info.generation)) throw new Error('Invalid download response.');
      var parts = [];
      for (var offset = 0; offset < info.size; offset += info.chunkSize) {
        var response = await getUrl({ documentId: documentId, storagePath: storagePath,
          offset: offset, generation: info.generation });
        if (response.data.offset !== offset) throw new Error('Unexpected download chunk.');
        var binary = atob(response.data.bytes);
        if (binary.length !== Math.min(info.chunkSize, info.size - offset)) throw new Error('Incomplete file; retry download.');
        var bytes = new Uint8Array(binary.length);
        for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        parts.push(bytes);
      }
      return URL.createObjectURL(new Blob(parts, { type: 'application/octet-stream' }));
    },

    // ── ArcGIS maps ───────────────────────────────────────────────────────────
    getMaps: async function (propertyId) {
      var snap = await db.collection('arcgisMaps')
        .where('propertyId', '==', propertyId)
        .where('clientVisible', '==', true)
        .where('active', '==', true)
        .get();
      return snapToArr(snap).map(function (d) {
        return {
          id: d.id, title: d.title, description: d.description,
          geometryJson: d.geometryJson, layerType: d.layerType, clientVisible: d.clientVisible,
          embed_url: d.embedUrl, arcgis_webmap_url: d.arcgisWebMapUrl,
          arcgis_experience_url: d.arcgisExperienceUrl
        };
      });
    },

    // ── Messages ──────────────────────────────────────────────────────────────
    getMessages: async function (clientId) {
      var snap = await db.collection('messages')
        .where('clientId', '==', clientId)
        .where('clientVisible', '==', true)
        .orderBy('updatedAt', 'desc')
        .get();
      return snapToArr(snap).map(normMessage);
    },

    getMessageEntries: async function (messageId) {
      var snap = await db.collection('messageEntries')
        .where('messageId', '==', messageId)
        .where('internalOnly', '==', false)
        .orderBy('createdAt', 'asc')
        .get();
      return snapToArr(snap).map(normEntry);
    },

    sendMessage: async function (payload) {
      var user = window.shcFirebaseAuth.currentUser;
      if (!user) throw new Error('Not authenticated.');

      var msgRef = db.collection('messages').doc();
      var entryRef = db.collection('messageEntries').doc();
      var batch = db.batch();
      batch.set(msgRef, {
        clientId:     payload.clientId,
        propertyId:   payload.propertyId || null,
        subject:      payload.subject,
        category:     payload.category || 'general',
        status:       'open',
        createdBy:    user.uid,
        clientVisible: true,
        createdAt:    now(),
        updatedAt:    now()
      });

      batch.set(entryRef, {
        messageId:    msgRef.id,
        clientId:     payload.clientId,
        senderId:     user.uid,
        body:         payload.body,
        internalOnly: false,
        createdAt:    now()
      });

      await batch.commit();
      return { id: msgRef.id };
    },

    replyToMessage: async function (messageId, body) {
      var user = window.shcFirebaseAuth.currentUser;
      if (!user) throw new Error('Not authenticated.');

      var msgDoc = await db.collection('messages').doc(messageId).get();
      if (!msgDoc.exists) throw new Error('Message not found.');

      var batch=db.batch();
      batch.set(db.collection('messageEntries').doc(), {
        messageId:    messageId,
        clientId:     msgDoc.data().clientId,
        senderId:     user.uid,
        body:         body,
        internalOnly: false,
        createdAt:    now()
      });

      batch.update(db.collection('messages').doc(messageId), {
        updatedAt: now(),
        status: 'open'
      });
      await batch.commit();
    },

    // ── Notifications ─────────────────────────────────────────────────────────
    getUnreadNotifications: async function () {
      var user = window.shcFirebaseAuth.currentUser;
      if (!user) return [];
      var snap = await db.collection('notifications')
        .where('userId', '==', user.uid)
        .where('readAt', '==', null)
        .orderBy('createdAt', 'desc')
        .limit(25)
        .get();
      return snapToArr(snap).map(convertTimestamps);
    },

    markNotificationRead: async function (notificationId) {
      await db.collection('notifications').doc(notificationId).update({ readAt: now() });
    },

    // ── Account / profile ─────────────────────────────────────────────────────
    updateProfile: async function (fields) {
      var user = window.shcFirebaseAuth.currentUser;
      if (!user) throw new Error('Not authenticated.');
      var allowedFields = { firstName: fields.first_name ?? fields.firstName, lastName: fields.last_name ?? fields.lastName, phone: fields.phone };
      Object.keys(allowedFields).forEach(function (k) { if (allowedFields[k] === undefined) delete allowedFields[k]; else if(typeof allowedFields[k] !== 'string' || allowedFields[k].length > (k==='phone'?40:100)) throw new Error('Profile field is too long.'); });
      await db.collection('users').doc(user.uid).update({ ...allowedFields, updatedAt: now() });
    },

    // ══════════════════════════════════════════════════════════════════════════
    // STAFF-FACING QUERIES
    // ══════════════════════════════════════════════════════════════════════════

    staff: {

      // ── Dashboard counts ────────────────────────────────────────────────────
      getDashboardCounts: async function () {
        var [clients, properties, projects, inquiries, accessReqs] = await Promise.all([
          db.collection('clients').where('status', '==', 'active').get(),
          db.collection('properties').where('status', '==', 'active').get(),
          db.collection('projects').get(),
          db.collection('inquiries').where('status', '==', 'new').get(),
          db.collection('accessRequests').where('status', '==', 'pending').get()
        ]);
        var awaitingReview = projects.docs.filter(function (d) { return d.data().clientReviewStatus === 'awaiting_review'; }).length;
        return {
          clients:       clients.size,
          properties:    properties.size,
          awaitingReview:awaitingReview,
          inquiries:     inquiries.size,
          accessRequests:accessReqs.size
        };
      },

      // ── Clients ─────────────────────────────────────────────────────────────
      getAllClients: async function () {
        var snap = await db.collection('clients').orderBy('displayName').get();
        return snapToArr(snap).map(function (d) {
          return { ...d, legal_name: d.legalName, display_name: d.displayName, primary_contact_name: d.primaryContactName };
        });
      },

      createClient: async function (data) {
        var user = window.shcFirebaseAuth.currentUser;
        var ref = await db.collection('clients').add({
          legalName:           data.legal_name || data.legalName || '',
          displayName:         data.display_name || data.displayName || '',
          primaryContactName:  data.primary_contact_name || data.primaryContactName || '',
          email:               data.email || '',
          phone:               data.phone || '',
          city:                data.city || '',
          state:               data.state || '',
          status:              data.status || 'active',
          createdAt:           now(),
          createdBy:           user ? user.uid : null,
          updatedAt:           now()
        });
        return { id: ref.id };
      },

      updateClient: async function (id, data) {
        var user = window.shcFirebaseAuth.currentUser;
        var update = {};
        if (data.legal_name !== undefined || data.legalName !== undefined) update.legalName = data.legal_name !== undefined ? data.legal_name : data.legalName;
        if (data.display_name !== undefined || data.displayName !== undefined) update.displayName = data.display_name !== undefined ? data.display_name : data.displayName;
        if (data.primary_contact_name !== undefined || data.primaryContactName !== undefined) update.primaryContactName = data.primary_contact_name !== undefined ? data.primary_contact_name : data.primaryContactName;
        if (data.email !== undefined)  update.email  = data.email;
        if (data.phone !== undefined)  update.phone  = data.phone;
        if (data.city  !== undefined)  update.city   = data.city;
        if (data.state !== undefined)  update.state  = data.state;
        if (data.status!== undefined)  update.status = data.status;
        update.updatedAt  = now();
        update.updatedBy  = user ? user.uid : null;
        await db.collection('clients').doc(id).update(update);
      },

      // ── Properties ──────────────────────────────────────────────────────────
      getMapLayers: async function(propertyId) {
        return snapToArr(await db.collection('arcgisMaps').where('propertyId','==',propertyId).get()).map(function(d){
          return {...d, embed_url:d.embedUrl, arcgis_webmap_url:d.arcgisWebMapUrl, arcgis_experience_url:d.arcgisExperienceUrl};
        });
      },
      addMapLayer: async function(propertyId, title, layerType, geometry) {
        var property = await db.collection('properties').doc(propertyId).get();
        if (!property.exists || !property.data().clientId) throw Error('Property is not assigned to a client.');
        if (!Object.hasOwn(window.shcGIS.TYPES,layerType) || !title.trim()) throw Error('Choose a layer type and title.');
        var geometryJson=JSON.stringify(window.shcGIS.validate(geometry));
        return db.collection('arcgisMaps').add({propertyId:propertyId,clientId:property.data().clientId,
          title:title.trim().slice(0,160),layerType:layerType,geometryJson:geometryJson,
          active:true,clientVisible:false,createdAt:now(),updatedAt:now()});
      },
      setMapVisibility: async function(propertyId, id, action) {
        var ref=db.collection('arcgisMaps').doc(id);
        await db.runTransaction(async function(tx){
          var snap=await tx.get(ref);
          if(!snap.exists||snap.data().propertyId!==propertyId||!snap.data().geometryJson)throw Error('Layer not found on this property.');
          if(!['publish','hide','archive'].includes(action))throw Error('Invalid map action.');
          if(snap.data().active!==true)throw Error('Layer is archived.');
          tx.update(ref,{clientVisible:action==='publish',active:action!=='archive',updatedAt:now()});
        });
      },

      getAllProperties: async function () {
        var snap = await db.collection('properties').orderBy('name').get();
        var props = snapToArr(snap);
        // Enrich with client displayName
        var clientIds = [...new Set(props.map(function (p) { return p.clientId; }).filter(Boolean))];
        var clientMap = {};
        for (var i = 0; i < clientIds.length; i += 10) {
          var clientSnap = await db.collection('clients').where(firebase.firestore.FieldPath.documentId(), 'in', clientIds.slice(i, i + 10)).get();
          clientSnap.docs.forEach(function (d) { clientMap[d.id] = d.data(); });
        }
        return props.map(function (p) {
          return {
            ...p,
            clients: clientMap[p.clientId] ? { display_name: clientMap[p.clientId].displayName } : null,
            next_review_date: p.nextReviewDate ? (typeof p.nextReviewDate.toDate === 'function' ? p.nextReviewDate.toDate().toISOString() : p.nextReviewDate) : null
          };
        });
      },

      getPropertyInternalNotes: async function (propertyId) {
        var snap = await db.collection('propertiesInternal').doc(propertyId).get();
        return snap.exists ? (snap.data().internalOwnershipNotes || '') : '';
      },

      createProperty: async function (data) {
        var user = window.shcFirebaseAuth.currentUser;
        var ref = db.collection('properties').doc();
        var batch = db.batch();
        batch.set(ref, {
          clientId:              data.client_id || data.clientId || '',
          name:                  data.name || '',
          acreage:               data.acreage ? parseFloat(data.acreage) : null,
          county:                data.county || '',
          state:                 data.state || '',
          physicalAddress:       data.physical_address || data.physicalAddress || '',
          nextReviewDate:        data.next_review_date || data.nextReviewDate || null,
          primaryObjectives:     data.primary_objectives || data.primaryObjectives || '',
          clientManagementSummary: data.management_summary_client || data.clientManagementSummary || '',
          status:                data.status || 'active',
          createdAt:             now(),
          createdBy:             user ? user.uid : null,
          updatedAt:             now()
        });
        if (data.ownership_notes_internal !== undefined || data.internalOwnershipNotes !== undefined) {
          batch.set(db.collection('propertiesInternal').doc(ref.id), {
            internalOwnershipNotes: data.ownership_notes_internal !== undefined ? data.ownership_notes_internal : data.internalOwnershipNotes,
            createdAt: now(), updatedAt: now()
          });
        }
        await batch.commit();
        return { id: ref.id };
      },

      updateProperty: async function (id, data) {
        var user = window.shcFirebaseAuth.currentUser;
        var update = {};
        if (data.name !== undefined)             update.name             = data.name;
        if (data.acreage !== undefined)          update.acreage          = data.acreage ? parseFloat(data.acreage) : null;
        if (data.county !== undefined)           update.county           = data.county;
        if (data.state !== undefined)            update.state            = data.state;
        if (data.physical_address !== undefined) update.physicalAddress  = data.physical_address;
        if (data.client_id !== undefined)        update.clientId         = data.client_id;
        if (data.next_review_date !== undefined) update.nextReviewDate   = data.next_review_date || null;
        if (data.primary_objectives !== undefined) update.primaryObjectives = data.primary_objectives;
        if (data.management_summary_client !== undefined) update.clientManagementSummary = data.management_summary_client;
        if (data.status !== undefined)           update.status           = data.status;
        update.updatedAt = now();
        update.updatedBy = user ? user.uid : null;
        var batch = db.batch();
        batch.update(db.collection('properties').doc(id), update);
        if (data.ownership_notes_internal !== undefined) {
          batch.set(db.collection('propertiesInternal').doc(id),
            { internalOwnershipNotes: data.ownership_notes_internal || '', updatedAt: now() },
            { merge: true }
          );
        }
        await batch.commit();
      },

      // ── Projects (staff view) ────────────────────────────────────────────────
      getAllProjects: async function (propertyId) {
        var q = db.collection('projects');
        if (propertyId) q = q.where('propertyId', '==', propertyId);
        var snap = await q.get();
        var projects = snapToArr(snap).sort(function (a, b) {
          return String(convertTimestamps(b).createdAt || '').localeCompare(String(convertTimestamps(a).createdAt || ''));
        });
        // Enrich with property name
        var propIds = [...new Set(projects.map(function (p) { return p.propertyId; }).filter(Boolean))];
        var propMap = {};
        for (var i = 0; i < propIds.length; i += 10) {
          var propSnap = await db.collection('properties').where(firebase.firestore.FieldPath.documentId(), 'in', propIds.slice(i, i + 10)).get();
          propSnap.docs.forEach(function (d) { propMap[d.id] = d.data(); });
        }
        // Fetch private fields only for the staff API. Existing projects that
        // have not been edited yet retain their legacy values for staff review.
        var internal = await Promise.all(projects.map(function (p) {
          return db.collection('projectsInternal').doc(p.id).get();
        }));
        return projects.map(function (p, i) {
          var privateData = internal[i].exists ? internal[i].data() : {};
          var merged = Object.assign({}, p);
          if (privateData.staffDescription !== undefined) merged.description = privateData.staffDescription;
          if (privateData.serviceDetails !== undefined) merged.serviceDetails = privateData.serviceDetails;
          if (privateData.projectMap !== undefined) merged.projectMap = privateData.projectMap;
          return {
            ...normProject(merged),
            properties: propMap[p.propertyId] ? { name: propMap[p.propertyId].name } : null
          };
        });
      },

      upsertProject: async function (data) {
        var user = window.shcFirebaseAuth.currentUser;
        var ref = data.id ? db.collection('projects').doc(data.id) : db.collection('projects').doc();
        var update = { ...data, updatedAt: now(), updatedBy: user ? user.uid : null };
        delete update.id;

        var privateData = { updatedAt: now(), updatedBy: user ? user.uid : null };
        if (data.description !== undefined) {
          privateData.staffDescription = data.description;
          update.description = data.clientNotes || '';
        }
        if (data.serviceDetails !== undefined || data.service_details !== undefined) {
          privateData.serviceDetails = data.serviceDetails || data.service_details || {};
        }
        if (data.projectMap !== undefined || data.project_map !== undefined) {
          privateData.projectMap = data.projectMap || data.project_map || {};
        }
        ['serviceDetails', 'service_details', 'projectMap', 'project_map'].forEach(function (key) {
          if (data.id) update[key] = FieldValue.delete();
          else delete update[key];
        });
        if (data.status === 'draft' || data.status === 'archived') {
          update.clientVisible = false;
          update.client_visible = false;
        }
        var batch = db.batch();
        if (data.id) batch.update(ref, update);
        else batch.set(ref, { ...update, createdAt: now(), createdBy: user ? user.uid : null });
        batch.set(db.collection('projectsInternal').doc(ref.id), privateData, { merge: true });
        await batch.commit();
        return { id: ref.id };
      },

      // ── Inquiries ────────────────────────────────────────────────────────────
      getInquiries: async function () {
        var snap = await db.collection('inquiries').orderBy('createdAt', 'desc').get();
        return snapToArr(snap).map(function (d) {
          return {
            ...convertTimestamps(d),
            inquiry_type: d.inquiryType,
            created_at: d.createdAt ? (typeof d.createdAt.toDate === 'function' ? d.createdAt.toDate().toISOString() : d.createdAt) : null
          };
        });
      },

      updateInquiryStatus: async function (id, status) {
        await db.collection('inquiries').doc(id).update({ status: status, updatedAt: now() });
      },

      // ── Access requests ──────────────────────────────────────────────────────
      getAccessRequests: async function () {
        var snap = await db.collection('accessRequests').orderBy('createdAt', 'desc').get();
        return snapToArr(snap).map(function (d) {
          return {
            ...convertTimestamps(d),
            client_name: d.clientName, property_name: d.propertyName,
            created_at: d.createdAt ? (typeof d.createdAt.toDate === 'function' ? d.createdAt.toDate().toISOString() : d.createdAt) : null
          };
        });
      },

      updateAccessRequestStatus: async function (id, status) {
        var user = window.shcFirebaseAuth.currentUser;
        await db.collection('accessRequests').doc(id).update({
          status: status,
          reviewedBy: user ? user.uid : null,
          reviewedAt: now(),
          updatedAt: now()
        });
      },

      // ── Invite client user (via Cloud Function) ───────────────────────────────
      inviteClientUser: async function (email, clientId, accessLevel) {
        var invite = fns.httpsCallable('inviteClientUser');
        var result = await invite({ email: email, clientId: clientId, accessLevel: accessLevel });
        return result.data;
      },

      // ── Disable / enable user (via Cloud Function) ────────────────────────────
      disableUser: async function (uid) {
        var disable = fns.httpsCallable('disableUser');
        var result = await disable({ uid: uid });
        return result.data;
      },

      enableUser: async function (uid) {
        var enable = fns.httpsCallable('enableUser');
        var result = await enable({ uid: uid });
        return result.data;
      },

      // ── Assign role (via Cloud Function) ─────────────────────────────────────
      assignRole: async function (uid, role) {
        var assign = fns.httpsCallable('assignRole');
        var result = await assign({ uid: uid, role: role });
        return result.data;
      },

      // ── Documents / Reports for admin property workspace ──────────────────
      getDocumentsForProperty: async function (propertyId) {
        var snap = await db.collection('documents')
          .where('propertyId', '==', propertyId)
          .get();

        // Include drafts and legacy records without a publishedAt field.
        return snapToArr(snap).map(normDocument).sort(function (a, b) {
          return String(b.published_at || b.createdAt || '').localeCompare(String(a.published_at || a.createdAt || ''));
        });
      },

      uploadDocumentForProperty: async function (payload) {
        var user = window.shcFirebaseAuth.currentUser;
        if (!user) throw new Error('Not authenticated.');
        if (!payload.file || !payload.file.size) throw new Error('Choose a non-empty file to upload.');
        if (!payload.clientId || !payload.propertyId) throw new Error('Select a client property.');
        if (payload.file.size > 50 * 1024 * 1024) throw new Error('The maximum file size is 50 MB.');

        var originalName = payload.file.name || '';
        var extension = originalName.toLowerCase().split('.').pop();
        // Browser MIME types for Office and GIS files vary. Use the explicit
        // supported extension mapping; the Storage Rules enforce the same list.
        var types = {
          pdf: 'application/pdf',
          doc: 'application/msword',
          docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
          csv: 'text/csv', geojson: 'application/json', json: 'application/json',
          kml: 'application/vnd.google-earth.kml+xml', kmz: 'application/vnd.google-earth.kmz',
          zip: 'application/zip'
        };
        var mime = Object.prototype.hasOwnProperty.call(types, extension) ? types[extension] : '';
        if (!mime || originalName.indexOf('.') < 0) throw new Error('Unsupported file type. Select PDF, Word, image, CSV, GIS or ZIP.');

        var prop = await db.collection('properties').doc(payload.propertyId).get();
        if (!prop.exists || prop.data().clientId !== payload.clientId) {
          throw new Error('The selected property does not belong to this client. Reload the property workspace.');
        }

        var safeName = originalName.toLowerCase().replace(/[^a-z0-9.\-_]+/g, '-').replace(/^-+|-+$/g, '');
        // Use a Firestore-generated unique ID in the filename to prevent
        // overwrites on simultaneous uploads or retries.
        var ref = db.collection('documents').doc();
        var storagePath = 'documents/' + payload.clientId + '/' + payload.propertyId + '/' + ref.id + '-' + safeName;
        var fileRef = storage.ref().child(storagePath);
        // Upload privately, even if explicitly published later.
        await fileRef.put(payload.file, {
          contentType: mime,
          contentDisposition: 'attachment',
          customMetadata: { clientId: payload.clientId, propertyId: payload.propertyId, uploadedBy: user.uid }
        });

        var isPublished = payload.documentStatus === 'published' && payload.clientVisible === true;
        var docData = {
          clientId: payload.clientId, propertyId: payload.propertyId,
          title: (payload.title || '').trim() || originalName,
          documentType: payload.documentType || 'Report',
          originalFilename: originalName, storagePath: storagePath, contentType: mime,
          documentStatus: isPublished ? 'published' : 'draft',
          clientVisible: isPublished,
          publishedAt: isPublished ? now() : null,
          createdAt: now(), createdBy: user.uid, updatedAt: now(), updatedBy: user.uid
        };
        try {
          await ref.set(docData);
        } catch (err) {
          // Avoid leaving orphaned files if Firestore rejects metadata. If
          // cleanup also fails, preserve the original error for troubleshooting.
          try { await fileRef.delete(); } catch (cleanupErr) {
            console.error('Failed to clean up an incomplete document upload:', cleanupErr.code || cleanupErr.message);
          }
          throw err;
        }
        return { id: ref.id, storagePath: storagePath };
      },

      updateDocument: async function (id, data) {
        var user = window.shcFirebaseAuth.currentUser;
        if (!user) throw new Error('Not authenticated.');
        var update = { updatedAt: now(), updatedBy: user.uid };
        if (data.title !== undefined) update.title = data.title;
        if (data.documentType !== undefined) update.documentType = data.documentType;
        if (data.documentStatus !== undefined || data.clientVisible !== undefined) {
          if (data.documentStatus === 'published' && data.clientVisible === true) {
            update.documentStatus = 'published';
            update.clientVisible = true;
            update.publishedAt = now();
          } else {
            update.documentStatus = data.documentStatus === 'archived' ? 'archived' : 'draft';
            update.clientVisible = false;
            update.publishedAt = null;
          }
        }
        await db.collection('documents').doc(id).update(update);
      },

      getAdminDocumentUrl: async function (documentId) {
        // Staff storage reads are already enforced by the deployed Storage
        // Rules. Fetch authenticated bytes, not a persistent download token.
        var docSnap = await db.collection('documents').doc(documentId).get();
        if (!docSnap.exists) throw new Error('Document not found.');
        var record = docSnap.data();
        var storagePath = record.storagePath;
        var pieces = typeof storagePath === 'string' ? storagePath.split('/') : [];
        var canonical = pieces.length === 4 && pieces[0] === 'documents' &&
          pieces[1] === record.clientId && pieces[2] === record.propertyId && !!pieces[3];
        var legacy = pieces.length === 4 && pieces[0] === 'clients' &&
          pieces[1] === record.clientId && ['documents', 'reports'].includes(pieces[2]) && !!pieces[3];
        if (!canonical && !legacy) throw new Error('Invalid document storage location.');
        try {
          var timeout;
          var direct = import('https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js').then(function (sdk) {
            return sdk.getBlob(storage.ref().child(storagePath), 50 * 1024 * 1024);
          });
          var deadline = new Promise(function (_, reject) {
            timeout = setTimeout(function () { reject(new Error('Storage read timed out.')); }, 15000);
          });
          var blob;
          try { blob = await Promise.race([direct, deadline]); }
          finally { clearTimeout(timeout); }
          if (!blob.size) throw new Error('Empty file.');
          return URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
        } catch (directErr) {
          console.warn('Authenticated staff storage read failed:', directErr.code || directErr.message);
          return await window.shcApi.getDocumentUrl(documentId);
        }
      },
      // ── Audit log ────────────────────────────────────────────────────────────
      getAuditLog: async function (opts) {
        var q = db.collection('auditLogs').orderBy('createdAt', 'desc').limit(200);
        if (opts && opts.collection) q = q.where('collection', '==', opts.collection);
        var snap = await q.get();
        return snapToArr(snap).map(function (d) {
          return {
            ...convertTimestamps(d),
            table_name: d.collection,
            record_id: d.docId,
            user_id: d.userId,
            action: d.action,
            created_at: d.createdAt ? (typeof d.createdAt.toDate === 'function' ? d.createdAt.toDate().toISOString() : d.createdAt) : null
          };
        });
      },

      // ── Publish / unpublish (via Cloud Function) ──────────────────────────────
      publishRecord: async function (collection, docId) {
        var fn = fns.httpsCallable('publishRecord');
        return (await fn({ collection: collection, docId: docId })).data;
      },

      unpublishRecord: async function (collection, docId) {
        var fn = fns.httpsCallable('unpublishRecord');
        return (await fn({ collection: collection, docId: docId })).data;
      }

    }

  };

})();
