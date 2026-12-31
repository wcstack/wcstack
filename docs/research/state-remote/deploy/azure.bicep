// Azure: Container Apps, with Azure Database for PostgreSQL:
//   az deployment group create -g GROUP -f deploy/azure.bicep -p image=… environmentId=… databaseUrl='postgres://USER:PASSWORD@HOST:5432/DB?sslmode=verify-full'
param image string
param environmentId string
@secure()
param databaseUrl string
param location string = resourceGroup().location
@description('For an app with files: a storage account in this group, with a private container "files"')
param storageAccount string = ''

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' existing = if (storageAccount != '') { name: storageAccount
  resource blobs 'blobServices' existing = { name: 'default'
    resource files 'containers' existing = { name: 'files' }
  }
}
// (made before the app: its first start already uses it)
resource who 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = { name: 'cart', location: location }
// Storage Blob Data Contributor, for this app and this one container: no key
resource mayStore 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (storageAccount != '') {
  name: guid(resourceGroup().id, storageAccount, 'files', 'cart')
  scope: storage::blobs::files
  properties: { principalId: who.properties.principalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'ba92f5b4-2d11-453d-a403-e96b0029c9fe') }
}

resource cart 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'cart'
  location: location
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${who.id}': {} } }
  dependsOn: [ mayStore ]
  properties: {
    environmentId: environmentId
    configuration: {
      activeRevisionsMode: 'Single'
      // (its limit of 4 minutes without a word is never reached: the server pings each page every 25 s)
      ingress: { external: true, targetPort: 8080, transport: 'auto', allowInsecure: false, stickySessions: { affinity: 'sticky' } }
      secrets: [ { name: 'database-url', value: databaseUrl } ]
    }
    template: {
      terminationGracePeriodSeconds: 30
      containers: [
        {
          name: 'cart'
          image: image
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: concat([ { name: 'DATABASE_URL', secretRef: 'database-url' }, { name: 'PG_CONNECTIONS', value: '4' } ], storageAccount == '' ? [] : [ { name: 'AZURE_CLIENT_ID', value: who.properties.clientId }, { name: 'FILES_BUCKET', value: 'https://${storageAccount}.blob.${environment().suffixes.storage}/files' } ])
          probes: [ { type: 'Readiness', httpGet: { path: '/wcs-health', port: 8080 }, periodSeconds: 5 } ]
        }
      ]
      // (a connection counts as a request while it is open)
      scale: { minReplicas: 1, maxReplicas: 10, rules: [ { name: 'pages', http: { metadata: { concurrentRequests: '500' } } } ] }
    }
  }
}
output address string = cart.properties.configuration.ingress.fqdn
