import orderModel from "../models/orderModel.js"
import userModel from "../models/uesrModel.js"
import productModel from "../models/productModel.js"
import Stripe from "stripe"


const currency='inr'
const deliveryAmount=15000 // paise

const stripe=new Stripe(process.env.STRIPE_KEY)

const priceOrder=async(requestedItems)=>{
    if (!Array.isArray(requestedItems) || requestedItems.length === 0){
        throw new Error("Your cart is empty")
    }

    const requested=requestedItems.map((item)=>{
        if (typeof item?._id !== "string" || !/^[0-9a-f]{24}$/i.test(item._id)){
            throw new Error("Invalid product ID")
        }
        if (!Number.isSafeInteger(item.quantity) || item.quantity < 1){
            throw new Error("Quantity must be a positive whole number")
        }
        return {id:item._id.toLowerCase(),quantity:item.quantity}
    })
    const ids=[...new Set(requested.map(({id})=>id))]
    const products=await productModel.find({_id:{$in:ids}}).lean()
    const catalog=new Map(products.map((product)=>[String(product._id),product]))

    let total=deliveryAmount
    const pricedItems=requested.map(({id,quantity})=>{
        const product=catalog.get(id)
        if (!product){
            throw new Error("A book in your cart is no longer available")
        }
        const unitAmount=Math.round(product.price * 100)
        if (!Number.isSafeInteger(unitAmount) || unitAmount < 0 || unitAmount / 100 !== product.price){
            throw new Error("A book in your cart has an invalid price")
        }
        total+=unitAmount * quantity
        if (!Number.isSafeInteger(total)){
            throw new Error("Order total is too large")
        }
        return {item:{...product,quantity},unitAmount}
    })

    const amount=total / 100
    if (Math.round(amount * 100) !== total){
        throw new Error("Order total is too large")
    }
    return {pricedItems,amount}
}

const placeOrder=async(req,res)=>{
    try{
        const {userId,items:requestedItems,address}=req.body
        const {pricedItems,amount}=await priceOrder(requestedItems)
        
        const orderData={
            userId,
            items:pricedItems.map(({item})=>item),
            amount,
            address,
            paymentMethod:"COD",
            payment:false,
            date:Date.now()
        }
        const newOrder =new orderModel(orderData)
        await newOrder.save()
        await userModel.findByIdAndUpdate(userId,{cartData:{}})
        res.json({success:true,message:"Order placed"})

    }
    catch(error){
        console.log(error)
        res.json({success:false,message:error.message})
        
    }
}

const placeOrderStripe=async(req,res)=>{
    try{
        const {userId,items:requestedItems,address}=req.body
        const {pricedItems,amount}=await priceOrder(requestedItems)
        const {origin} =req.headers
        
        const orderData={
            userId,
            items:pricedItems.map(({item})=>item),
            amount,
            address,
            paymentMethod:"Stripe",
            payment:false,
            date:Date.now()
        }
        const newOrder =new orderModel(orderData)
        await newOrder.save()
        const line_items=pricedItems.map(({item,unitAmount})=>({
            price_data:{
                currency:currency,
                product_data:{
                    name:item.name 
                },
                unit_amount:unitAmount
                
            },
            quantity:item.quantity
        }))
        line_items.push({
            price_data:{
                currency:currency,
                product_data:{
                    name:'Delivery Charges'
                },
                unit_amount:deliveryAmount
                
            },
            quantity: 1

            
            })
            const session=await stripe.checkout.sessions.create({
                success_url:`${origin}/verify?success=true&orderId=${newOrder._id}`,
                cancel_url:`${origin}/verify?success=false&orderId=${newOrder._id}`,
                line_items,
                mode:'payment'

        })
        res.json({success:true,session_url:session.url});

    }
    catch(error){
        console.log(error)
        res.json({success:false,message:error.message})
        
    }
}



const verifyStripe=async(req,res)=>{
    const {orderId,success,userId}=req.body
    try{
        if (success==="true"){
            await orderModel.findByIdAndUpdate(orderId,{payment:true})
            await userModel.findByIdAndUpdate(userId,{cartData:{}})
            res.json({success:true})
        }
        else{
            await orderModel.findOneAndDelete(orderId)
            res.json({success:false})
        }

    }
    catch(error){
        console.log(error)
        res.json({success:false,message:error.message})

    }
}

const allOrders=async(req,res)=>{
    try{
        const orders=await orderModel.find({})
        res.json({success:true,orders})


    }
    catch(error){
        console.log(error)
        res.json({success:false,message:error.message})
        
    }
}


const userOrders=async(req,res)=>{
    try{
        const {userId}=req.body
        const orders=await orderModel.find({userId})
        res.json({success:true,orders})

    }
    catch(error){
        console.log(error)
        res.json({success:false,message:error.message})
        
    }
}
const UpdateStatus=async(req,res)=>{
    try{
        const {orderId,status}=req.body
        await orderModel.findByIdAndUpdate(orderId,{status})
        res.json({success:true,message:'Status Upadated'})

    }
    catch(error){
        console.log(error)
        res.json({success:false,message:error.message})
        
    }
}


export {placeOrder,placeOrderStripe,allOrders,userOrders,verifyStripe,UpdateStatus}