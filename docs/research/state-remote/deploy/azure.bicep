// Azure: Container Apps, with Azure Database for PostgreSQL:
//   az deployment group create -g GROUP -f deploy/azure.bicep -p image=… environmentId=… databaseUrl='postgres://USER:PASSWORD@HOST:5432/DB?sslmode=verify-full'
param image string
param environmentId string
@secure()
param databaseUrl string
param location string = resourceGroup().location

resource cart 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'cart'
  location: location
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
          env: [ { name: 'DATABASE_URL', secretRef: 'database-url' }, { name: 'PG_CONNECTIONS', value: '4' } ]
          probes: [ { type: 'Readiness', httpGet: { path: '/wcs-health', port: 8080 }, periodSeconds: 5 } ]
        }
      ]
      // (a connection counts as a request while it is open)
      scale: { minReplicas: 1, maxReplicas: 10, rules: [ { name: 'pages', http: { metadata: { concurrentRequests: '500' } } } ] }
    }
  }
}
output address string = cart.properties.configuration.ingress.fqdn
