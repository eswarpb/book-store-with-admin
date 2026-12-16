import assert from 'node:assert/strict'
import test from 'node:test'
import mongoose from 'mongoose'
import Stripe from 'stripe'
import orderModel from '../models/orderModel.js'
import productModel from '../models/productModel.js'
import userModel from '../models/uesrModel.js'

const stripeKey = 'synthetic-test-key'
const sessions = Object.getPrototypeOf(new Stripe(stripeKey).checkout.sessions)
const originalKey = process.env.STRIPE_KEY
process.env.STRIPE_KEY = stripeKey
const {placeOrder,placeOrderStripe} = await import('../controllers/orderController.js')
if (originalKey === undefined) delete process.env.STRIPE_KEY
else process.env.STRIPE_KEY = originalKey

const catalog = [
    {_id:new mongoose.Types.ObjectId(),name:'Current edition',price:19.99,image:'current.jpg'},
    {_id:new mongoose.Types.ObjectId(),name:'Second book',price:12.34,image:'second.jpg'}
]
const cart = catalog.map((product,index)=>({_id:String(product._id),quantity:index + 1}))
const userId = String(new mongoose.Types.ObjectId())

function setup(t){
    const find = t.mock.method(productModel.collection,'find',({_id})=>({
        toArray:async()=>catalog.filter((product)=>_id.$in.some((id)=>id.equals(product._id)))
    }))
    const save = t.mock.method(orderModel.prototype,'save',async function(){
        await this.validate()
    })
    const clearCart = t.mock.method(userModel,'findByIdAndUpdate',async()=>{})
    const create = t.mock.method(sessions,'create',async()=>({url:'https://checkout.example.test'}))
    return {find,save,clearCart,create}
}

async function checkout(handler,items,extra){
    let response
    await handler(
        {body:{userId,address:{city:'Pune'},items,...extra},headers:{origin:'https://shop.example.test'}},
        {json:(body)=>{response=body}}
    )
    return response
}

test('cash on delivery saves current catalog details and the full order amount',async(t)=>{
    const {find,save,clearCart,create} = setup(t)
    const legacyCart = [{...cart[0],name:'Previous edition',price:21,image:'old.jpg'},cart[1]]
    const response = await checkout(placeOrder,legacyCart,{amount:195.68})
    assert.equal(response.success,true)
    const order = save.mock.calls[0].this
    assert.equal(order.amount,194.67)
    assert.deepEqual(order.toObject().items,catalog.map((product,i)=>({...product,quantity:i + 1})))
    assert.equal(find.mock.callCount(),1)
    assert.deepEqual(clearCart.mock.calls[0].arguments,[userId,{cartData:{}}])
    assert.equal(create.mock.callCount(),0)
})

test('Stripe receives the same merchandise and delivery amounts saved on the order',async(t)=>{
    const {save,clearCart,create} = setup(t)
    const response = await checkout(placeOrderStripe,cart)
    assert.deepEqual(response,{success:true,session_url:'https://checkout.example.test'})
    const order = save.mock.calls[0].this
    const {line_items} = create.mock.calls[0].arguments[0]
    assert.deepEqual(line_items.map(({price_data,quantity})=>[
        price_data.product_data.name,price_data.currency,price_data.unit_amount,quantity
    ]),[
        ['Current edition','inr',1999,1],
        ['Second book','inr',1234,2],
        ['Delivery Charges','inr',15000,1]
    ])
    assert.equal(line_items.reduce((sum,line)=>sum + line.price_data.unit_amount * line.quantity,0) / 100,order.amount)
    assert.equal(order.payment,false)
    assert.equal(clearCart.mock.callCount(),0)
})

test('both handlers reject invalid carts before saving an order or creating a session',async(t)=>{
    const {save,clearCart,create} = setup(t)
    t.mock.method(console,'log',()=>{})
    const cases = [
        [[],/cart is empty/],
        [[{...cart[0],_id:'invalid'}],/Invalid product ID/],
        [[{...cart[0],quantity:1.5}],/positive whole number/],
        [[{...cart[0],quantity:0}],/positive whole number/],
        [[{...cart[0],quantity:'2'}],/positive whole number/],
        [[{...cart[0],_id:String(new mongoose.Types.ObjectId())}],/no longer available/]
    ]
    for (const handler of [placeOrder,placeOrderStripe]){
        for (const [items,message] of cases){
            const response = await checkout(handler,items)
            assert.equal(response.success,false)
            assert.match(response.message,message)
        }
    }
    for (const mock of [save,clearCart,create]){
        assert.equal(mock.mock.callCount(),0)
    }
})
