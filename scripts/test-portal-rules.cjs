'use strict';
// Run against local Firestore + Storage emulators, never a production project.
// Requires firebase and @firebase/rules-unit-testing.
const fs = require('node:fs');
const path = require('node:path');
const {initializeTestEnvironment, assertSucceeds, assertFails} = require('@firebase/rules-unit-testing');
const {doc, setDoc, getDoc} = require('firebase/firestore');
const {ref, uploadBytes, getMetadata, deleteObject} = require('firebase/storage');
async function main() {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
    throw new Error('Start local Firestore and Storage emulators first.');
  }
  const root = path.resolve(__dirname,'..');
  const env=await initializeTestEnvironment({
    projectId:'demo-shc-portal-regressions',
    firestore:{rules:fs.readFileSync(path.join(root,'firestore.rules'),'utf8')},
    storage:{rules:fs.readFileSync(path.join(root,'storage.rules'),'utf8')}
  });
  try {
    const admin=env.authenticatedContext('staff',{role:'staff_admin'});
    const field=env.authenticatedContext('field',{role:'field_staff'});
    const owner=env.authenticatedContext('owner',{role:'client_owner',clientIds:['c1']});
    const other=env.authenticatedContext('other',{role:'client_owner',clientIds:['c2']});
    const anon=env.unauthenticatedContext();
    const adminDb=admin.firestore();
    await env.withSecurityRulesDisabled(async context=>{
      const db=context.firestore();
      await setDoc(doc(db,'clients/c1'),{status:'active'});
      await setDoc(doc(db,'properties/p1'),{clientId:'c1',status:'active'});
      await setDoc(doc(db,'propertiesInternal/p1'),{internalOwnershipNotes:'private'});
      await setDoc(doc(db,'projects/q1'),{clientId:'c1',propertyId:'p1',status:'draft',clientVisible:false});
      await setDoc(doc(db,'projectsInternal/q1'),{staffDescription:'private'});
      await setDoc(doc(db,'documents/d1'),{clientId:'c1',propertyId:'p1',documentStatus:'draft',clientVisible:false});
      await setDoc(doc(db,'documents/d2'),{clientId:'c1',propertyId:'p1',documentStatus:'published',clientVisible:true});
    });
    await assertSucceeds(getDoc(doc(adminDb,'propertiesInternal/p1')));
    await assertFails(getDoc(doc(owner.firestore(),'propertiesInternal/p1')));
    await assertFails(getDoc(doc(other.firestore(),'properties/p1')));
    await assertFails(getDoc(doc(owner.firestore(),'projects/q1')));
    await assertFails(getDoc(doc(owner.firestore(),'projectsInternal/q1')));
    await assertFails(getDoc(doc(owner.firestore(),'documents/d1')));
    await assertSucceeds(getDoc(doc(owner.firestore(),'documents/d2')));
    await assertFails(getDoc(doc(other.firestore(),'documents/d2')));
    await assertFails(setDoc(doc(owner.firestore(),'projectActions/bypass'),{clientId:'c1',projectId:'q1',userId:'owner',actionType:'defer'}));

    const bytes=new Uint8Array([1,2,3]);
    const meta={contentType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      customMetadata:{clientId:'c1',propertyId:'p1',uploadedBy:'staff'}};
    const good=ref(admin.storage(),'documents/c1/p1/report.docx');
    await assertSucceeds(uploadBytes(good,bytes,meta));
    await assertSucceeds(getMetadata(good));
    await assertFails(getMetadata(ref(owner.storage(),'documents/c1/p1/report.docx')));
    await assertFails(getMetadata(ref(other.storage(),'documents/c1/p1/report.docx')));
    await assertFails(getMetadata(ref(anon.storage(),'documents/c1/p1/report.docx')));
    await assertFails(uploadBytes(ref(field.storage(),'documents/c1/p1/field.docx'),bytes,{...meta,customMetadata:{...meta.customMetadata,uploadedBy:'field'}}));
    await assertFails(uploadBytes(ref(owner.storage(),'documents/c1/p1/owner.docx'),bytes,{...meta,customMetadata:{...meta.customMetadata,uploadedBy:'owner'}}));
    await assertFails(uploadBytes(ref(admin.storage(),'documents/c1/p1/wrong.docx'),bytes,{...meta,customMetadata:{...meta.customMetadata,propertyId:'p2'}}));
    await assertFails(uploadBytes(ref(admin.storage(),'documents/c1/p1/unsafe.html'),bytes,{...meta,contentType:'text/html'}));
    await assertFails(uploadBytes(ref(admin.storage(),'documents/c1/p1/wrong-mime.docx'),bytes,{...meta,contentType:'application/pdf'}));
    await assertFails(uploadBytes(good,bytes,meta));
    await assertSucceeds(deleteObject(good));
    console.log('Firestore and Storage emulator authorization checks passed.');
  } finally {
    await env.cleanup();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
